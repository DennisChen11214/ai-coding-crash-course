import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

// Import after mock so the module picks up our test db
import { getCourseStudentList } from "./analyticsService";
import { isCourseCompleted } from "./progressService";

describe("analyticsService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  describe("getCourseStudentList", () => {
    function createStudent(name: string) {
      return testDb
        .insert(schema.users)
        .values({
          name,
          email: `${name.toLowerCase()}@example.com`,
          role: schema.UserRole.Student,
        })
        .returning()
        .get();
    }

    function enroll(userId: number, enrolledAt?: string, completedAt?: string) {
      testDb
        .insert(schema.enrollments)
        .values({ userId, courseId: base.course.id, enrolledAt, completedAt })
        .run();
    }

    function createLessons(count: number, modulePosition = 1) {
      const mod = testDb
        .insert(schema.modules)
        .values({
          courseId: base.course.id,
          title: `Module ${modulePosition}`,
          position: modulePosition,
        })
        .returning()
        .get();

      return Array.from({ length: count }, (_, i) =>
        testDb
          .insert(schema.lessons)
          .values({
            moduleId: mod.id,
            title: `Lesson ${modulePosition}.${i + 1}`,
            position: i + 1,
          })
          .returning()
          .get()
      );
    }

    function completeLessons(userId: number, lessons: { id: number }[]) {
      for (const lesson of lessons) {
        testDb
          .insert(schema.lessonProgress)
          .values({
            userId,
            lessonId: lesson.id,
            status: schema.LessonProgressStatus.Completed,
          })
          .run();
      }
    }

    it("returns no students for a course nobody has enrolled in", () => {
      createLessons(2);

      expect(getCourseStudentList(base.course.id).students).toEqual([]);
    });

    it("lists each student's contact details, enrollment date, progress and status", () => {
      const lessons = createLessons(3);
      const ada = createStudent("Ada");
      const bob = createStudent("Bob");
      const cat = createStudent("Cat");
      enroll(ada.id, "2026-01-01T00:00:00.000Z");
      enroll(bob.id, "2026-02-01T00:00:00.000Z");
      enroll(cat.id, "2026-03-01T00:00:00.000Z");
      completeLessons(ada.id, lessons);
      completeLessons(bob.id, lessons.slice(0, 1));

      const { students } = getCourseStudentList(base.course.id);

      expect(students).toMatchObject([
        {
          userId: ada.id,
          name: "Ada",
          email: "ada@example.com",
          enrolledAt: "2026-01-01T00:00:00.000Z",
          progress: 100,
          status: "completed",
        },
        {
          userId: bob.id,
          name: "Bob",
          email: "bob@example.com",
          enrolledAt: "2026-02-01T00:00:00.000Z",
          progress: 33,
          status: "in_progress",
        },
        {
          userId: cat.id,
          name: "Cat",
          email: "cat@example.com",
          enrolledAt: "2026-03-01T00:00:00.000Z",
          progress: 0,
          status: "not_started",
        },
      ]);
      for (const student of students) {
        expect(student.status === "completed").toBe(
          isCourseCompleted(student.userId, base.course.id)
        );
      }
    });

    it("does not count a lesson that is only in progress", () => {
      const [lesson] = createLessons(1);
      enroll(base.user.id);
      testDb
        .insert(schema.lessonProgress)
        .values({
          userId: base.user.id,
          lessonId: lesson.id,
          status: schema.LessonProgressStatus.InProgress,
        })
        .run();

      expect(getCourseStudentList(base.course.id).students).toMatchObject([
        { progress: 0, status: "not_started" },
      ]);
    });

    it("is not completed when progress rounds to 100% before the last lesson is done", () => {
      const lessons = createLessons(200);
      enroll(base.user.id);
      completeLessons(base.user.id, lessons.slice(0, 199));

      expect(getCourseStudentList(base.course.id).students).toMatchObject([
        { progress: 100, status: "in_progress" },
      ]);
    });

    it("ignores the enrollment completion date, and never completes a course with no lessons", () => {
      enroll(
        base.user.id,
        "2026-01-01T00:00:00.000Z",
        "2026-02-01T00:00:00.000Z"
      );

      expect(getCourseStudentList(base.course.id).students).toMatchObject([
        { progress: 0, status: "not_started" },
      ]);
    });

    it("counts duplicate enrollment and progress records once", () => {
      const lessons = createLessons(2);
      enroll(base.user.id, "2026-02-01T00:00:00.000Z");
      enroll(base.user.id, "2026-01-01T00:00:00.000Z");
      completeLessons(base.user.id, [lessons[0], lessons[0]]);

      const { students } = getCourseStudentList(base.course.id);

      expect(students).toHaveLength(1);
      expect(students[0]).toMatchObject({
        enrolledAt: "2026-01-01T00:00:00.000Z",
        progress: 50,
        status: "in_progress",
      });
    });

    it("leaves out other courses' students and progress", () => {
      createLessons(1);
      enroll(base.user.id);
      const otherCourse = testDb
        .insert(schema.courses)
        .values({
          title: "Other Course",
          slug: "other-course",
          description: "Another course",
          salesCopy: "Sales copy",
          instructorId: base.instructor.id,
          categoryId: base.category.id,
          status: schema.CourseStatus.Published,
        })
        .returning()
        .get();
      const otherModule = testDb
        .insert(schema.modules)
        .values({ courseId: otherCourse.id, title: "Other", position: 1 })
        .returning()
        .get();
      const otherLesson = testDb
        .insert(schema.lessons)
        .values({ moduleId: otherModule.id, title: "Other", position: 1 })
        .returning()
        .get();
      completeLessons(base.user.id, [otherLesson]);
      testDb
        .insert(schema.enrollments)
        .values({
          userId: createStudent("Elsewhere").id,
          courseId: otherCourse.id,
        })
        .run();

      expect(getCourseStudentList(base.course.id).students).toMatchObject([
        { userId: base.user.id, progress: 0, status: "not_started" },
      ]);
    });

    function createQuiz(lessonId: number, title: string) {
      return testDb
        .insert(schema.quizzes)
        .values({ lessonId, title, passingScore: 0.7 })
        .returning()
        .get();
    }

    function attempt(
      userId: number,
      quizId: number,
      score: number,
      passed: boolean
    ) {
      testDb
        .insert(schema.quizAttempts)
        .values({ userId, quizId, score, passed })
        .run();
    }

    it("shows each student's best score per quiz, and null for quizzes not attempted", () => {
      // Created out of order, to check quizzes follow course order
      const [later] = createLessons(1, 2);
      const [earlier] = createLessons(1, 1);
      const laterQuiz = createQuiz(later.id, "Later Quiz");
      const earlierQuiz = createQuiz(earlier.id, "Earlier Quiz");
      const ada = createStudent("Ada");
      const bob = createStudent("Bob");
      enroll(ada.id);
      enroll(bob.id);
      attempt(ada.id, earlierQuiz.id, 0.4, false);
      attempt(ada.id, earlierQuiz.id, 0.9, true);
      attempt(ada.id, earlierQuiz.id, 0.6, false);
      attempt(bob.id, laterQuiz.id, 0, false);

      const { students, quizCount } = getCourseStudentList(base.course.id);

      expect(quizCount).toBe(2);
      expect(students.map((s) => s.quizScores)).toEqual([
        [
          {
            quizId: earlierQuiz.id,
            quizTitle: "Earlier Quiz",
            lessonTitle: "Lesson 1.1",
            bestScore: 0.9,
            passed: true,
          },
          {
            quizId: laterQuiz.id,
            quizTitle: "Later Quiz",
            lessonTitle: "Lesson 2.1",
            bestScore: null,
            passed: null,
          },
        ],
        [
          {
            quizId: earlierQuiz.id,
            quizTitle: "Earlier Quiz",
            lessonTitle: "Lesson 1.1",
            bestScore: null,
            passed: null,
          },
          {
            quizId: laterQuiz.id,
            quizTitle: "Later Quiz",
            lessonTitle: "Lesson 2.1",
            bestScore: 0,
            passed: false,
          },
        ],
      ]);
    });

    it("prefers a passed attempt when best scores tie", () => {
      const [lesson] = createLessons(1);
      const quiz = createQuiz(lesson.id, "Quiz");
      enroll(base.user.id);
      attempt(base.user.id, quiz.id, 0.7, false);
      attempt(base.user.id, quiz.id, 0.7, true);
      attempt(base.user.id, quiz.id, 0.7, false);

      const { students } = getCourseStudentList(base.course.id);

      expect(students[0].quizScores).toMatchObject([
        { bestScore: 0.7, passed: true },
      ]);
    });

    it("counts the course's quizzes even when it has no students", () => {
      const [lesson] = createLessons(1);
      createQuiz(lesson.id, "Quiz");

      expect(getCourseStudentList(base.course.id)).toEqual({
        students: [],
        quizCount: 1,
      });
    });
  });
});
