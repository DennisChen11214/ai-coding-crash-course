import { eq, and, desc, sql } from "drizzle-orm";
import { db } from "~/db";
import {
  enrollments,
  lessonProgress,
  lessons,
  modules,
  quizAttempts,
  quizzes,
  users,
  LessonProgressStatus,
} from "~/db/schema";
import { getTotalLessonCount } from "~/services/progressService";

// ─── Analytics Service ───
// Read-only figures for instructors about their courses and students.
// Uses positional parameters (project convention).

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

  const courseQuizzes = db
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

  const bestAttempts = new Map(
    db
      .select()
      .from(rankedAttempts)
      .where(eq(rankedAttempts.rank, 1))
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
