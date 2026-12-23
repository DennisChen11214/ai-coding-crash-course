import { eq, and, desc, inArray, sql } from "drizzle-orm";
import { db } from "~/db";
import {
  courses,
  enrollments,
  lessonProgress,
  lessons,
  modules,
  purchases,
  quizAttempts,
  quizzes,
  users,
  CourseStatus,
  LessonProgressStatus,
} from "~/db/schema";
import { getTotalLessonCount } from "~/services/progressService";

// ─── Analytics Service ───
// Read-only figures for instructors about their courses and students.
// Figures come from grouped queries rather than one query per course or per
// student.
// Uses positional parameters (project convention).

// ─── Overview ───

/**
 * Everything the instructor analytics overview page shows. `now` decides which
 * 12 months the monthly figures cover.
 */
export function getInstructorOverview(
  instructorId: number,
  now: Date = new Date()
) {
  const instructorCourses = db
    .select({ id: courses.id, title: courses.title, status: courses.status })
    .from(courses)
    .where(eq(courses.instructorId, instructorId))
    .all();

  // Distinct, because nothing in the database prevents duplicate enrollments.
  const studentCounts = new Map(
    db
      .select({
        courseId: enrollments.courseId,
        count: sql<number>`count(distinct ${enrollments.userId})`,
      })
      .from(enrollments)
      .innerJoin(courses, eq(enrollments.courseId, courses.id))
      .where(eq(courses.instructorId, instructorId))
      .groupBy(enrollments.courseId)
      .all()
      .map((row) => [row.courseId, row.count])
  );

  // Counted separately: summing the per-course counts would count someone
  // enrolled in two courses twice.
  const headline = db
    .select({ count: sql<number>`count(distinct ${enrollments.userId})` })
    .from(enrollments)
    .innerJoin(courses, eq(enrollments.courseId, courses.id))
    .where(eq(courses.instructorId, instructorId))
    .get();

  // Cents. Includes every purchase, whether or not the buyer (or their team)
  // has enrolled.
  const revenues = new Map(
    db
      .select({
        courseId: purchases.courseId,
        total: sql<number>`sum(${purchases.amountPaid})`,
      })
      .from(purchases)
      .innerJoin(courses, eq(purchases.courseId, courses.id))
      .where(eq(courses.instructorId, instructorId))
      .groupBy(purchases.courseId)
      .all()
      .map((row) => [row.courseId, row.total])
  );

  const includedCourses = instructorCourses.filter(
    (course) =>
      course.status !== CourseStatus.Draft ||
      studentCounts.has(course.id) ||
      revenues.has(course.id)
  );

  return {
    // Separate from an empty course list, which can also mean only hidden drafts.
    hasCourses: instructorCourses.length > 0,
    studentCount: headline?.count ?? 0,
    revenue: [...revenues.values()].reduce((sum, total) => sum + total, 0),
    months: getMonthlyTrends(instructorId, now),
    courses: includedCourses
      .map((course) => ({
        ...course,
        studentCount: studentCounts.get(course.id) ?? 0,
        revenue: revenues.get(course.id) ?? 0,
      }))
      .sort((a, b) => b.revenue - a.revenue || a.title.localeCompare(b.title)),
  };
}

const TREND_MONTHS = 12;

/**
 * Revenue and new enrollments for each of the last 12 calendar months (UTC), oldest first and
 * including the current one. Months with no activity are zero.
 */
function getMonthlyTrends(instructorId: number, now: Date) {
  // Hidden drafts need no filtering: they have no purchases or enrollments.
  const revenueMonth = sql<string>`strftime('%Y-%m', ${purchases.createdAt})`;
  const revenues = new Map(
    db
      .select({
        month: revenueMonth,
        total: sql<number>`sum(${purchases.amountPaid})`,
      })
      .from(purchases)
      .innerJoin(courses, eq(purchases.courseId, courses.id))
      .where(eq(courses.instructorId, instructorId))
      .groupBy(revenueMonth)
      .all()
      .map((row) => [row.month, row.total])
  );

  // One row per student and course, because duplicate enrollment records are
  // possible. The earliest is when the student joined.
  const firstEnrollments = db
    .select({
      month: sql<string>`strftime('%Y-%m', min(${enrollments.enrolledAt}))`.as(
        "month"
      ),
    })
    .from(enrollments)
    .innerJoin(courses, eq(enrollments.courseId, courses.id))
    .where(eq(courses.instructorId, instructorId))
    .groupBy(enrollments.userId, enrollments.courseId)
    .as("first_enrollments");

  const enrollmentCounts = new Map(
    db
      .select({
        month: firstEnrollments.month,
        count: sql<number>`count(*)`,
      })
      .from(firstEnrollments)
      .groupBy(sql`${firstEnrollments.month}`)
      .all()
      .map((row) => [row.month, row.count])
  );

  return Array.from({ length: TREND_MONTHS }, (_, i) => {
    const monthsAgo = TREND_MONTHS - 1 - i;
    // Date.UTC carries a negative month into the previous year.
    const month = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1)
    )
      .toISOString()
      .slice(0, 7);

    return {
      month,
      revenue: revenues.get(month) ?? 0,
      enrollments: enrollmentCounts.get(month) ?? 0,
    };
  });
}

// ─── Shared Quiz Queries ───

/** A course's quizzes, in course order. */
function getCourseQuizzes(courseId: number) {
  return db
    .select({
      quizId: quizzes.id,
      quizTitle: quizzes.title,
      lessonTitle: lessons.title,
    })
    .from(quizzes)
    .innerJoin(lessons, eq(quizzes.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .orderBy(modules.position, lessons.position, quizzes.id)
    .all();
}

/**
 * A subquery with one row per student and quiz in a course: the student's best
 * attempt, with the pass result recorded on it. Includes students who are no
 * longer enrolled.
 */
function bestAttemptsForCourse(courseId: number) {
  // Rank 1 is a student's best attempt at a quiz. On a tied score, a passed
  // attempt wins.
  const rankedAttempts = db
    .select({
      userId: quizAttempts.userId,
      quizId: quizAttempts.quizId,
      score: quizAttempts.score,
      passed: quizAttempts.passed,
      rank: sql<number>`row_number() over (
        partition by ${quizAttempts.userId}, ${quizAttempts.quizId}
        order by ${desc(quizAttempts.score)}, ${desc(quizAttempts.passed)}
      )`.as("attempt_rank"),
    })
    .from(quizAttempts)
    .innerJoin(quizzes, eq(quizAttempts.quizId, quizzes.id))
    .innerJoin(lessons, eq(quizzes.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .as("ranked_attempts");

  return db
    .select({
      userId: rankedAttempts.userId,
      quizId: rankedAttempts.quizId,
      score: rankedAttempts.score,
      passed: rankedAttempts.passed,
    })
    .from(rankedAttempts)
    .where(eq(rankedAttempts.rank, 1))
    .as("best_attempts");
}

// ─── Course Breakdown ───

/**
 * Where a course's students get stuck: how many finished each lesson, and how
 * they scored on each quiz, both in course order. Only currently enrolled
 * students count. Rates and scores are fractions of 1, or null when there is
 * nobody to calculate them from.
 */
export function getCourseBreakdown(courseId: number) {
  const studentCount =
    db
      .select({ count: sql<number>`count(distinct ${enrollments.userId})` })
      .from(enrollments)
      .where(eq(enrollments.courseId, courseId))
      .get()?.count ?? 0;

  const enrolledUserIds = db
    .select({ userId: enrollments.userId })
    .from(enrollments)
    .where(eq(enrollments.courseId, courseId));

  // The progress conditions sit on the join, so that lessons nobody has
  // completed still come back, with a count of zero.
  const lessonRows = db
    .select({
      moduleId: modules.id,
      moduleTitle: modules.title,
      id: lessons.id,
      title: lessons.title,
      completedCount: sql<number>`count(distinct ${lessonProgress.userId})`,
    })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .leftJoin(
      lessonProgress,
      and(
        eq(lessonProgress.lessonId, lessons.id),
        eq(lessonProgress.status, LessonProgressStatus.Completed),
        inArray(lessonProgress.userId, enrolledUserIds)
      )
    )
    .where(eq(modules.courseId, courseId))
    .groupBy(lessons.id)
    .orderBy(modules.position, modules.id, lessons.position, lessons.id)
    .all();

  const courseModules = new Map<
    number,
    {
      id: number;
      title: string;
      lessons: {
        id: number;
        title: string;
        completedCount: number;
        completionRate: number | null;
      }[];
    }
  >();
  for (const { moduleId, moduleTitle, ...lesson } of lessonRows) {
    const courseModule = courseModules.get(moduleId) ?? {
      id: moduleId,
      title: moduleTitle,
      lessons: [],
    };
    courseModule.lessons.push({
      ...lesson,
      completionRate:
        studentCount === 0 ? null : lesson.completedCount / studentCount,
    });
    courseModules.set(moduleId, courseModule);
  }

  const bestAttempts = bestAttemptsForCourse(courseId);
  const quizFigures = new Map(
    db
      .select({
        quizId: bestAttempts.quizId,
        attemptedCount: sql<number>`count(*)`,
        averageBestScore: sql<number>`avg(${bestAttempts.score})`,
        passRate: sql<number>`avg(${bestAttempts.passed})`,
      })
      .from(bestAttempts)
      .where(inArray(bestAttempts.userId, enrolledUserIds))
      .groupBy(bestAttempts.quizId)
      .all()
      .map((row) => [row.quizId, row])
  );

  return {
    studentCount,
    modules: [...courseModules.values()],
    quizzes: getCourseQuizzes(courseId).map((quiz) => {
      const figures = quizFigures.get(quiz.quizId);
      return {
        ...quiz,
        attemptedCount: figures?.attemptedCount ?? 0,
        averageBestScore: figures?.averageBestScore ?? null,
        passRate: figures?.passRate ?? null,
      };
    }),
  };
}

export type CourseBreakdown = ReturnType<typeof getCourseBreakdown>;

// ─── Student List ───

export type CourseStudentStatus = "completed" | "in_progress" | "not_started";

/**
 * Every student enrolled in a course, with their progress, status and best
 * score per quiz.
 */
export function getCourseStudentList(courseId: number) {
  const lessonCount = getTotalLessonCount(courseId);

  // Grouped, because duplicate enrollment records are possible.
  const enrolledStudents = db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      enrolledAt: sql<string>`min(${enrollments.enrolledAt})`,
    })
    .from(enrollments)
    .innerJoin(users, eq(enrollments.userId, users.id))
    .where(eq(enrollments.courseId, courseId))
    .groupBy(users.id)
    .orderBy(sql`min(${enrollments.id})`)
    .all();

  const completedLessonCounts = new Map(
    db
      .select({
        userId: lessonProgress.userId,
        count: sql<number>`count(distinct ${lessonProgress.lessonId})`,
      })
      .from(lessonProgress)
      .innerJoin(lessons, eq(lessonProgress.lessonId, lessons.id))
      .innerJoin(modules, eq(lessons.moduleId, modules.id))
      .where(
        and(
          eq(modules.courseId, courseId),
          eq(lessonProgress.status, LessonProgressStatus.Completed)
        )
      )
      .groupBy(lessonProgress.userId)
      .all()
      .map((row) => [row.userId, row.count])
  );

  const courseQuizzes = getCourseQuizzes(courseId);

  const bestAttempts = new Map(
    db
      .select()
      .from(bestAttemptsForCourse(courseId))
      .all()
      .map((row) => [`${row.userId}:${row.quizId}`, row])
  );

  const students = enrolledStudents.map((student) => {
    const completedCount = completedLessonCounts.get(student.userId) ?? 0;
    const progress =
      lessonCount === 0 ? 0 : Math.round((completedCount / lessonCount) * 100);

    return {
      ...student,
      progress,
      status: getStudentStatus(completedCount, lessonCount, progress),
      quizScores: courseQuizzes.map((quiz) => {
        const best = bestAttempts.get(`${student.userId}:${quiz.quizId}`);
        return {
          ...quiz,
          bestScore: best?.score ?? null,
          passed: best?.passed ?? null,
        };
      }),
    };
  });

  return { students, quizCount: courseQuizzes.length };
}

export type CourseStudentList = ReturnType<typeof getCourseStudentList>;

// "completed" must agree with isCourseCompleted in progressService.
function getStudentStatus(
  completedCount: number,
  lessonCount: number,
  progress: number
): CourseStudentStatus {
  if (lessonCount > 0 && completedCount === lessonCount) return "completed";
  return progress > 0 ? "in_progress" : "not_started";
}
