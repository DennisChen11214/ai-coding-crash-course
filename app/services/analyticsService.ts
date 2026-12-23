import { eq, sql } from "drizzle-orm";
import { db } from "~/db";
import { courses, CourseStatus, enrollments, purchases } from "~/db/schema";

// ─── Analytics Service ───
// Aggregates how an instructor's courses are doing. Figures come from grouped
// queries rather than one query per course or per student.
// Uses positional parameters (project convention).

/** Everything the instructor analytics overview page shows. */
export function getInstructorOverview(instructorId: number) {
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
    courses: includedCourses
      .map((course) => ({
        ...course,
        studentCount: studentCounts.get(course.id) ?? 0,
        revenue: revenues.get(course.id) ?? 0,
      }))
      .sort((a, b) => b.revenue - a.revenue || a.title.localeCompare(b.title)),
  };
}
