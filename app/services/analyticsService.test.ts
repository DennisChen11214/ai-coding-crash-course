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
import {
  getCourseBreakdown,
  getCourseStudentList,
  getInstructorOverview,
} from "./analyticsService";
import { redeemCoupon } from "./couponService";
import { rateCourse } from "./courseRatingService";
import { isCourseCompleted } from "./progressService";
import { createPurchase, createTeamPurchase } from "./purchaseService";

describe("analyticsService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  describe("getInstructorOverview", () => {
    let uniqueCounter = 0;

    function createUser(role = schema.UserRole.Student) {
      const n = ++uniqueCounter;
      return testDb
        .insert(schema.users)
        .values({ name: `User ${n}`, email: `user-${n}@example.com`, role })
        .returning()
        .get();
    }

    function createCourse(
      title: string,
      status = schema.CourseStatus.Published,
      instructorId = base.instructor.id
    ) {
      return testDb
        .insert(schema.courses)
        .values({
          title,
          slug: `course-${++uniqueCounter}`,
          description: "A course",
          salesCopy: "Sales copy",
          instructorId,
          categoryId: base.category.id,
          status,
        })
        .returning()
        .get();
    }

    function enroll(userId: number, courseId: number) {
      testDb.insert(schema.enrollments).values({ userId, courseId }).run();
    }

    it("counts a student once in the headline and once in each course", () => {
      const second = createCourse("Second Course");
      const other = createUser();
      enroll(base.user.id, base.course.id);
      enroll(base.user.id, second.id);
      enroll(other.id, second.id);

      const overview = getInstructorOverview(base.instructor.id);

      expect(overview.studentCount).toBe(2);
      const counts = Object.fromEntries(
        overview.courses.map((c) => [c.title, c.studentCount])
      );
      expect(counts).toEqual({ "Test Course": 1, "Second Course": 2 });
    });

    it("sums what buyers paid, with discounts applied and team purchases in full", () => {
      const second = createCourse("Second Course");
      const buyer = createUser();
      createPurchase(base.user.id, base.course.id, 4999, "US");
      createPurchase(buyer.id, base.course.id, 1500, "IN"); // regional discount
      createTeamPurchase(buyer.id, second.id, 25000, "US", 5);

      const overview = getInstructorOverview(base.instructor.id);

      expect(overview.revenue).toBe(31499);
      const revenue = Object.fromEntries(
        overview.courses.map((c) => [c.title, c.revenue])
      );
      expect(revenue).toEqual({ "Test Course": 6499, "Second Course": 25000 });
    });

    it("includes archived courses, and drafts only once they have students or purchases", () => {
      createCourse("Archived", schema.CourseStatus.Archived);
      createCourse("Empty Draft", schema.CourseStatus.Draft);
      const enrolledDraft = createCourse("Enrolled Draft", schema.CourseStatus.Draft);
      const purchasedDraft = createCourse("Purchased Draft", schema.CourseStatus.Draft);
      enroll(base.user.id, enrolledDraft.id);
      // A fully discounted purchase still counts as a purchase.
      createPurchase(base.user.id, purchasedDraft.id, 0, "US");

      const { courses } = getInstructorOverview(base.instructor.id);

      expect(courses.map((c) => [c.title, c.status]).sort()).toEqual([
        ["Archived", "archived"],
        ["Enrolled Draft", "draft"],
        ["Purchased Draft", "draft"],
        ["Test Course", "published"],
      ]);
    });

    it("sorts courses by revenue, highest first", () => {
      const high = createCourse("High");
      const middle = createCourse("Middle");
      createPurchase(base.user.id, base.course.id, 1000, "US");
      createPurchase(base.user.id, high.id, 10000, "US");
      createPurchase(base.user.id, middle.id, 9000, "US");

      const { courses } = getInstructorOverview(base.instructor.id);

      expect(courses.map((c) => c.title)).toEqual([
        "High",
        "Middle",
        "Test Course",
      ]);
    });

    it("returns zeros for an instructor with no courses", () => {
      const newcomer = createUser(schema.UserRole.Instructor);

      expect(getInstructorOverview(newcomer.id)).toMatchObject({
        hasCourses: false,
        studentCount: 0,
        revenue: 0,
        completionRate: null,
        averageQuizScore: null,
        rating: { average: null, count: 0 },
        courses: [],
      });
    });

    it("tells an instructor with only hidden drafts apart from one with no courses", () => {
      const drafter = createUser(schema.UserRole.Instructor);
      createCourse("Draft", schema.CourseStatus.Draft, drafter.id);

      const overview = getInstructorOverview(drafter.id);

      expect(overview.hasCourses).toBe(true);
      expect(overview.courses).toEqual([]);
    });

    it("leaves unredeemed team seats out of student counts", () => {
      const buyer = createUser();
      const { coupons } = createTeamPurchase(
        buyer.id,
        base.course.id,
        25000,
        "US",
        5
      );
      redeemCoupon(coupons[0].code, createUser().id, "US");
      redeemCoupon(coupons[1].code, createUser().id, "US");

      const overview = getInstructorOverview(base.instructor.id);

      expect(overview.studentCount).toBe(2);
      expect(overview.courses[0].studentCount).toBe(2);
    });

    it("counts a student with duplicate enrollment records once", () => {
      enroll(base.user.id, base.course.id);
      enroll(base.user.id, base.course.id);

      const overview = getInstructorOverview(base.instructor.id);

      expect(overview.studentCount).toBe(1);
      expect(overview.courses[0].studentCount).toBe(1);
    });

    it("excludes other instructors' courses, students and revenue", () => {
      const rival = createUser(schema.UserRole.Instructor);
      const rivalCourse = createCourse(
        "Rival Course",
        schema.CourseStatus.Published,
        rival.id
      );
      enroll(base.user.id, base.course.id);
      createPurchase(base.user.id, base.course.id, 2000, "US");
      const rivalStudent = createUser();
      enroll(rivalStudent.id, rivalCourse.id);
      createPurchase(rivalStudent.id, rivalCourse.id, 7000, "US");

      const overview = getInstructorOverview(base.instructor.id);

      expect(overview.studentCount).toBe(1);
      expect(overview.revenue).toBe(2000);
      expect(overview.courses.map((c) => c.title)).toEqual(["Test Course"]);
    });

    describe("monthly trends", () => {
      const now = new Date("2026-03-15T12:00:00.000Z");

      function purchaseAt(
        createdAt: string,
        amountPaid: number,
        courseId = base.course.id
      ) {
        testDb
          .insert(schema.purchases)
          .values({
            userId: base.user.id,
            courseId,
            amountPaid,
            createdAt,
          })
          .run();
      }

      function enrollAt(userId: number, courseId: number, enrolledAt: string) {
        testDb
          .insert(schema.enrollments)
          .values({ userId, courseId, enrolledAt })
          .run();
      }

      /** The months with any revenue or enrollments. */
      function activeMonths() {
        return getInstructorOverview(base.instructor.id, now).months.filter(
          (m) => m.revenue !== 0 || m.enrollments !== 0
        );
      }

      it("covers 12 months in date order across a new year, with revenue placed by purchase date", () => {
        purchaseAt("2025-12-31T23:59:59.999Z", 1000);
        purchaseAt("2026-01-01T00:00:00.000Z", 2000);
        purchaseAt("2026-01-20T09:30:00.000Z", 500);

        const { months } = getInstructorOverview(base.instructor.id, now);

        expect(months.map((m) => [m.month, m.revenue])).toEqual([
          ["2025-04", 0],
          ["2025-05", 0],
          ["2025-06", 0],
          ["2025-07", 0],
          ["2025-08", 0],
          ["2025-09", 0],
          ["2025-10", 0],
          ["2025-11", 0],
          ["2025-12", 1000],
          ["2026-01", 2500],
          ["2026-02", 0],
          ["2026-03", 0],
        ]);
      });

      it("places new enrollments by enrollment date, counting each course a student joins", () => {
        const second = createCourse("Second Course");
        const other = createUser();
        enrollAt(base.user.id, base.course.id, "2025-12-31T23:59:59.999Z");
        enrollAt(base.user.id, second.id, "2026-01-01T00:00:00.000Z");
        enrollAt(other.id, second.id, "2026-01-31T23:59:59.999Z");

        expect(activeMonths()).toEqual([
          { month: "2025-12", revenue: 0, enrollments: 1 },
          { month: "2026-01", revenue: 0, enrollments: 2 },
        ]);
      });

      it("counts duplicate enrollment records once, in the month the student first joined", () => {
        enrollAt(base.user.id, base.course.id, "2026-02-10T00:00:00.000Z");
        enrollAt(base.user.id, base.course.id, "2025-11-10T00:00:00.000Z");

        expect(activeMonths()).toEqual([
          { month: "2025-11", revenue: 0, enrollments: 1 },
        ]);
      });

      it("includes activity from the first instant of the window to the last", () => {
        for (const at of [
          "2025-03-31T23:59:59.999Z", // just before
          "2025-04-01T00:00:00.000Z",
          "2026-03-31T23:59:59.999Z",
          "2026-04-01T00:00:00.000Z", // just after
        ]) {
          purchaseAt(at, 1000);
          enrollAt(createUser().id, base.course.id, at);
        }

        expect(activeMonths()).toEqual([
          { month: "2025-04", revenue: 1000, enrollments: 1 },
          { month: "2026-03", revenue: 1000, enrollments: 1 },
        ]);
      });

      it.each([
        ["2025-12-31T23:59:59.999Z", "2025-01", "2025-12"],
        ["2026-01-01T00:00:00.000Z", "2025-02", "2026-01"],
        ["2026-01-31T12:00:00.000Z", "2025-02", "2026-01"],
      ])("at %s covers %s to %s", (time, first, last) => {
        const { months } = getInstructorOverview(
          base.instructor.id,
          new Date(time)
        );

        expect(months).toHaveLength(12);
        expect(months[0].month).toBe(first);
        expect(months[11].month).toBe(last);
      });

      it("returns 12 zero months when there is no activity", () => {
        const { months } = getInstructorOverview(base.instructor.id, now);

        expect(months).toHaveLength(12);
        expect(activeMonths()).toEqual([]);
      });

      it("includes archived and active draft courses but not other instructors' courses", () => {
        const at = "2026-02-10T00:00:00.000Z";
        const archived = createCourse("Archived", schema.CourseStatus.Archived);
        const draft = createCourse("Draft", schema.CourseStatus.Draft);
        const rival = createUser(schema.UserRole.Instructor);
        const rivalCourse = createCourse(
          "Rival Course",
          schema.CourseStatus.Published,
          rival.id
        );
        for (const course of [archived, draft, rivalCourse]) {
          purchaseAt(at, 1000, course.id);
          enrollAt(base.user.id, course.id, at);
        }

        expect(activeMonths()).toEqual([
          { month: "2026-02", revenue: 2000, enrollments: 2 },
        ]);
      });
    });
  });

  describe("getInstructorOverview completion, quiz and rating figures", () => {
    let uniqueCounter = 0;

    function createStudents(count: number) {
      return Array.from({ length: count }, () => {
        const n = ++uniqueCounter;
        return testDb
          .insert(schema.users)
          .values({
            name: `Student ${n}`,
            email: `student-${n}@example.com`,
            role: schema.UserRole.Student,
          })
          .returning()
          .get();
      });
    }

    function createCourse(title: string, instructorId = base.instructor.id) {
      return testDb
        .insert(schema.courses)
        .values({
          title,
          slug: `figures-course-${++uniqueCounter}`,
          description: "A course",
          salesCopy: "Sales copy",
          instructorId,
          categoryId: base.category.id,
          status: schema.CourseStatus.Published,
        })
        .returning()
        .get();
    }

    function createRivalCourse() {
      const rival = testDb
        .insert(schema.users)
        .values({
          name: "Rival",
          email: "rival@example.com",
          role: schema.UserRole.Instructor,
        })
        .returning()
        .get();
      return createCourse("Rival Course", rival.id);
    }

    function createLessons(courseId: number, count: number) {
      const mod = testDb
        .insert(schema.modules)
        .values({ courseId, title: "Module", position: 1 })
        .returning()
        .get();
      return Array.from({ length: count }, (_, i) =>
        testDb
          .insert(schema.lessons)
          .values({ moduleId: mod.id, title: `Lesson ${i + 1}`, position: i + 1 })
          .returning()
          .get()
      );
    }

    function enroll(userId: number, courseId: number) {
      testDb.insert(schema.enrollments).values({ userId, courseId }).run();
    }

    function recordProgress(
      userId: number,
      lessons: { id: number }[],
      status = schema.LessonProgressStatus.Completed
    ) {
      for (const lesson of lessons) {
        testDb
          .insert(schema.lessonProgress)
          .values({ userId, lessonId: lesson.id, status })
          .run();
      }
    }

    function getRow(courseId: number) {
      return getInstructorOverview(base.instructor.id).courses.find(
        (course) => course.id === courseId
      );
    }

    describe("completion", () => {
      it("combines completed, partly complete and not-started students", () => {
        const lessons = createLessons(base.course.id, 4);
        const [done, partial, starting, idle] = createStudents(4);
        for (const student of [done, partial, starting, idle]) {
          enroll(student.id, base.course.id);
        }
        recordProgress(done.id, lessons);
        recordProgress(partial.id, lessons.slice(0, 2));
        recordProgress(
          starting.id,
          lessons.slice(0, 1),
          schema.LessonProgressStatus.InProgress
        );

        // Mean of 100%, 50%, 0% and 0%
        expect(getRow(base.course.id)).toMatchObject({
          completionRate: 0.25,
          averageProgress: 0.375,
        });
      });

      it("counts every enrollment equally, leaving courses with no lessons out of the headline", () => {
        const small = createCourse("Small");
        const empty = createCourse("Empty");
        const baseLessons = createLessons(base.course.id, 2);
        const smallLessons = createLessons(small.id, 1);
        const students = createStudents(4);
        for (const student of students) enroll(student.id, base.course.id);
        enroll(students[0].id, small.id);
        enroll(students[0].id, empty.id);
        recordProgress(students[0].id, [...baseLessons, ...smallLessons]);

        // 2 of 5 enrollments, not the mean of 25% and 100%
        expect(getInstructorOverview(base.instructor.id).completionRate).toBe(0.4);
        expect(getRow(base.course.id)?.completionRate).toBe(0.25);
        expect(getRow(small.id)?.completionRate).toBe(1);
        expect(getRow(empty.id)).toMatchObject({
          completionRate: null,
          averageProgress: null,
        });
      });

      it("agrees with the progress service when progress rounds to 100% early", () => {
        const lessons = createLessons(base.course.id, 200);
        enroll(base.user.id, base.course.id);
        recordProgress(base.user.id, lessons.slice(0, 199));

        expect(isCourseCompleted(base.user.id, base.course.id)).toBe(false);
        expect(getRow(base.course.id)?.completionRate).toBe(0);

        recordProgress(base.user.id, lessons.slice(199));

        expect(isCourseCompleted(base.user.id, base.course.id)).toBe(true);
        expect(getRow(base.course.id)?.completionRate).toBe(1);
      });

      it("counts duplicate enrollment and progress records once", () => {
        const lessons = createLessons(base.course.id, 2);
        const [first, second] = createStudents(2);
        enroll(first.id, base.course.id);
        enroll(first.id, base.course.id);
        enroll(second.id, base.course.id);
        recordProgress(first.id, lessons);
        recordProgress(second.id, [lessons[0], lessons[0]]);

        expect(getRow(base.course.id)).toMatchObject({
          completionRate: 0.5,
          averageProgress: 0.75,
        });
      });

      it("ignores progress from students who are not enrolled, and other instructors' courses", () => {
        const lessons = createLessons(base.course.id, 1);
        const [enrolled, unenrolled] = createStudents(2);
        enroll(enrolled.id, base.course.id);
        recordProgress(unenrolled.id, lessons);
        const rivalCourse = createRivalCourse();
        const rivalLessons = createLessons(rivalCourse.id, 1);
        enroll(unenrolled.id, rivalCourse.id);
        recordProgress(unenrolled.id, rivalLessons);

        const overview = getInstructorOverview(base.instructor.id);

        expect(overview.completionRate).toBe(0);
        expect(overview.courses).toMatchObject([
          { completionRate: 0, averageProgress: 0 },
        ]);
      });

      it("has no completion figures for a course with lessons but no students", () => {
        createLessons(base.course.id, 2);

        const overview = getInstructorOverview(base.instructor.id);

        expect(overview.completionRate).toBeNull();
        expect(overview.courses).toMatchObject([
          { completionRate: null, averageProgress: null },
        ]);
      });
    });

    function createQuiz(lessonId: number) {
      return testDb
        .insert(schema.quizzes)
        .values({ lessonId, title: "Quiz", passingScore: 0.7 })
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

    describe("quizzes", () => {
      it("uses each student's best attempt per quiz, only for quizzes they attempted", () => {
        const [first, second] = createLessons(base.course.id, 2);
        const firstQuiz = createQuiz(first.id);
        const secondQuiz = createQuiz(second.id);
        const [ada, bob, idle] = createStudents(3);
        for (const student of [ada, bob, idle]) {
          enroll(student.id, base.course.id);
        }
        attempt(ada.id, firstQuiz.id, 0.25, false);
        attempt(ada.id, firstQuiz.id, 1, true);
        attempt(ada.id, firstQuiz.id, 0.5, false);
        attempt(ada.id, secondQuiz.id, 0.75, true);
        attempt(bob.id, firstQuiz.id, 0.5, false);

        // Best attempts: 100% passed, 75% passed, 50% failed
        const row = getRow(base.course.id);
        expect(row?.averageQuizScore).toBe(0.75);
        expect(row?.quizPassRate).toBeCloseTo(2 / 3);
      });

      it("uses the pass result recorded on the best attempt, not the score", () => {
        const [lesson] = createLessons(base.course.id, 1);
        const quiz = createQuiz(lesson.id);
        enroll(base.user.id, base.course.id);
        attempt(base.user.id, quiz.id, 0.7, true);
        attempt(base.user.id, quiz.id, 0.9, false);

        expect(getRow(base.course.id)).toMatchObject({
          averageQuizScore: 0.9,
          quizPassRate: 0,
        });
      });

      it("weighs every best attempt equally across courses of different sizes", () => {
        const small = createCourse("Small");
        const baseQuiz = createQuiz(createLessons(base.course.id, 1)[0].id);
        const smallQuiz = createQuiz(createLessons(small.id, 1)[0].id);
        const students = createStudents(3);
        for (const student of students) {
          enroll(student.id, base.course.id);
          attempt(student.id, baseQuiz.id, 1, true);
        }
        enroll(students[0].id, small.id);
        attempt(students[0].id, smallQuiz.id, 0, false);

        // 3 of 4, not the mean of 100% and 0%
        expect(
          getInstructorOverview(base.instructor.id).averageQuizScore
        ).toBe(0.75);
        expect(getRow(small.id)).toMatchObject({
          averageQuizScore: 0,
          quizPassRate: 0,
        });
      });

      it("leaves out students who are not enrolled in the quiz's course, and other instructors' quizzes", () => {
        const second = createCourse("Second");
        const rivalCourse = createRivalCourse();
        const quiz = createQuiz(createLessons(base.course.id, 1)[0].id);
        const rivalQuiz = createQuiz(createLessons(rivalCourse.id, 1)[0].id);
        const [enrolled, elsewhere] = createStudents(2);
        enroll(enrolled.id, base.course.id);
        enroll(elsewhere.id, second.id);
        enroll(elsewhere.id, rivalCourse.id);
        attempt(enrolled.id, quiz.id, 0.5, false);
        attempt(elsewhere.id, quiz.id, 1, true);
        attempt(elsewhere.id, rivalQuiz.id, 1, true);

        expect(
          getInstructorOverview(base.instructor.id).averageQuizScore
        ).toBe(0.5);
        expect(getRow(base.course.id)).toMatchObject({
          averageQuizScore: 0.5,
          quizPassRate: 0,
        });
      });

      it("counts a student with duplicate enrollment records once", () => {
        const quiz = createQuiz(createLessons(base.course.id, 1)[0].id);
        const [twice, once] = createStudents(2);
        enroll(twice.id, base.course.id);
        enroll(twice.id, base.course.id);
        enroll(once.id, base.course.id);
        attempt(twice.id, quiz.id, 1, true);
        attempt(once.id, quiz.id, 0.5, false);

        expect(getRow(base.course.id)).toMatchObject({
          averageQuizScore: 0.75,
          quizPassRate: 0.5,
        });
      });

      it("has no quiz figures when nobody has attempted a quiz", () => {
        createQuiz(createLessons(base.course.id, 1)[0].id);
        enroll(base.user.id, base.course.id);

        const overview = getInstructorOverview(base.instructor.id);

        expect(overview.averageQuizScore).toBeNull();
        expect(overview.courses).toMatchObject([
          { averageQuizScore: null, quizPassRate: null },
        ]);
      });
    });

    describe("ratings", () => {
      it("calculates the headline from the underlying ratings, not rounded course averages", () => {
        const second = createCourse("Second");
        const students = createStudents(7);
        // 13 / 6 = 2.17, shown as 2.2
        [2, 2, 2, 2, 2, 3].forEach((rating, i) =>
          rateCourse(students[i].id, base.course.id, rating)
        );
        rateCourse(students[6].id, second.id, 5);

        // 18 / 7 = 2.57. Averaging the two course averages would give 3.6.
        expect(getInstructorOverview(base.instructor.id).rating).toEqual({
          average: 2.6,
          count: 7,
        });
        expect(getRow(base.course.id)?.rating).toEqual({
          average: 2.2,
          count: 6,
        });
        expect(getRow(second.id)?.rating).toEqual({ average: 5, count: 1 });
      });

      it("does not compound rounding across courses", () => {
        const second = createCourse("Second");
        const students = createStudents(16);
        // 27 / 8 = 3.375, or 3.4 rounded, and 26 / 8 = 3.25, or 3.3 rounded
        [3, 3, 3, 3, 3, 4, 4, 4].forEach((rating, i) =>
          rateCourse(students[i].id, base.course.id, rating)
        );
        [3, 3, 3, 3, 3, 3, 4, 4].forEach((rating, i) =>
          rateCourse(students[8 + i].id, second.id, rating)
        );

        // 53 / 16 = 3.3125. Weighting the rounded averages gives 3.35, or 3.4.
        expect(getInstructorOverview(base.instructor.id).rating).toEqual({
          average: 3.3,
          count: 16,
        });
      });

      it("has no average without ratings, and ignores other instructors' ratings", () => {
        const rivalCourse = createRivalCourse();
        rateCourse(base.user.id, rivalCourse.id, 5);

        const overview = getInstructorOverview(base.instructor.id);

        expect(overview.rating).toEqual({ average: null, count: 0 });
        expect(overview.courses).toMatchObject([
          { rating: { average: null, count: 0 } },
        ]);
      });
    });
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

  describe("getCourseBreakdown", () => {
    let uniqueCounter = 0;

    function createStudent() {
      const n = ++uniqueCounter;
      return testDb
        .insert(schema.users)
        .values({
          name: `Student ${n}`,
          email: `breakdown-${n}@example.com`,
          role: schema.UserRole.Student,
        })
        .returning()
        .get();
    }

    function createEnrolledStudent() {
      const student = createStudent();
      enroll(student.id);
      return student;
    }

    function enroll(userId: number) {
      testDb
        .insert(schema.enrollments)
        .values({ userId, courseId: base.course.id })
        .run();
    }

    function createModule(title: string, position: number) {
      return testDb
        .insert(schema.modules)
        .values({ courseId: base.course.id, title, position })
        .returning()
        .get();
    }

    function createLesson(moduleId: number, title: string, position: number) {
      return testDb
        .insert(schema.lessons)
        .values({ moduleId, title, position })
        .returning()
        .get();
    }

    function recordProgress(
      userId: number,
      lessonId: number,
      status = schema.LessonProgressStatus.Completed
    ) {
      testDb
        .insert(schema.lessonProgress)
        .values({ userId, lessonId, status })
        .run();
    }

    it("lists lessons in course order, grouped by module", () => {
      // Created out of order, and with positions that restart in each module
      const second = createModule("Second", 2);
      const first = createModule("First", 1);
      createLesson(second.id, "2.1", 1);
      createLesson(first.id, "1.2", 2);
      createLesson(first.id, "1.1", 1);

      const { modules } = getCourseBreakdown(base.course.id);

      expect(
        modules.map((m) => [m.title, m.lessons.map((l) => l.title)])
      ).toEqual([
        ["First", ["1.1", "1.2"]],
        ["Second", ["2.1"]],
      ]);
    });

    it("gives the share of enrolled students who completed each lesson", () => {
      const mod = createModule("Module", 1);
      const popular = createLesson(mod.id, "Popular", 1);
      const started = createLesson(mod.id, "Started", 2);
      const [ada, bob, cat] = Array.from({ length: 4 }, createEnrolledStudent);
      recordProgress(ada.id, popular.id);
      recordProgress(bob.id, popular.id);
      recordProgress(cat.id, popular.id);
      recordProgress(
        ada.id,
        started.id,
        schema.LessonProgressStatus.InProgress
      );

      const { modules } = getCourseBreakdown(base.course.id);

      expect(modules[0].lessons).toEqual([
        {
          id: popular.id,
          title: "Popular",
          completedCount: 3,
          completionRate: 0.75,
        },
        { id: started.id, title: "Started", completedCount: 0, completionRate: 0 },
      ]);
    });

    it("ignores unenrolled students and duplicate records in lesson figures", () => {
      const lesson = createLesson(createModule("Module", 1).id, "Lesson", 1);
      const ada = createEnrolledStudent();
      enroll(ada.id);
      createEnrolledStudent();
      recordProgress(ada.id, lesson.id);
      recordProgress(ada.id, lesson.id);
      recordProgress(createStudent().id, lesson.id);

      const { modules } = getCourseBreakdown(base.course.id);

      expect(modules[0].lessons).toMatchObject([
        { completedCount: 1, completionRate: 0.5 },
      ]);
    });

    it("has no completion rate when nobody is enrolled", () => {
      createLesson(createModule("Module", 1).id, "Lesson", 1);

      const { modules } = getCourseBreakdown(base.course.id);

      expect(modules[0].lessons).toMatchObject([
        { completedCount: 0, completionRate: null },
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

    it("gives each quiz's figures from every student's best attempt, in course order", () => {
      const second = createModule("Second", 2);
      const first = createModule("First", 1);
      const laterQuiz = createQuiz(createLesson(second.id, "2.1", 1).id, "Later");
      const earlierQuiz = createQuiz(
        createLesson(first.id, "1.1", 1).id,
        "Earlier"
      );
      const [ada, bob] = Array.from({ length: 3 }, createEnrolledStudent);
      attempt(ada.id, earlierQuiz.id, 0.25, false);
      attempt(ada.id, earlierQuiz.id, 1, true);
      attempt(ada.id, earlierQuiz.id, 0.5, false);
      attempt(bob.id, earlierQuiz.id, 0.5, false);
      attempt(bob.id, laterQuiz.id, 0, false);

      const { quizzes } = getCourseBreakdown(base.course.id);

      expect(quizzes).toEqual([
        {
          quizId: earlierQuiz.id,
          quizTitle: "Earlier",
          lessonTitle: "1.1",
          attemptedCount: 2,
          averageBestScore: 0.75,
          passRate: 0.5,
        },
        {
          quizId: laterQuiz.id,
          quizTitle: "Later",
          lessonTitle: "2.1",
          attemptedCount: 1,
          averageBestScore: 0,
          passRate: 0,
        },
      ]);
    });

    it("uses the pass result recorded on the best attempt, not the quiz's passing score", () => {
      const lesson = createLesson(createModule("Module", 1).id, "Lesson", 1);
      const quiz = createQuiz(lesson.id, "Quiz");
      const [ada, bob] = Array.from({ length: 2 }, createEnrolledStudent);
      attempt(ada.id, quiz.id, 0.5, true); // below the passing score
      attempt(bob.id, quiz.id, 0.6, true);
      attempt(bob.id, quiz.id, 0.9, false); // best attempt, recorded as failed

      const { quizzes } = getCourseBreakdown(base.course.id);

      expect(quizzes[0].passRate).toBe(0.5);
    });

    it("ignores unenrolled students and duplicate enrollments in quiz figures", () => {
      const lesson = createLesson(createModule("Module", 1).id, "Lesson", 1);
      const quiz = createQuiz(lesson.id, "Quiz");
      const ada = createEnrolledStudent();
      enroll(ada.id);
      enroll(ada.id);
      const bob = createEnrolledStudent();
      attempt(ada.id, quiz.id, 1, true);
      attempt(bob.id, quiz.id, 0.5, false);
      attempt(createStudent().id, quiz.id, 0, false);

      const { quizzes } = getCourseBreakdown(base.course.id);

      expect(quizzes).toMatchObject([
        { attemptedCount: 2, averageBestScore: 0.75, passRate: 0.5 },
      ]);
    });

    it("has no score or pass rate for a quiz nobody enrolled has attempted", () => {
      const lesson = createLesson(createModule("Module", 1).id, "Lesson", 1);
      const quiz = createQuiz(lesson.id, "Quiz");
      createEnrolledStudent();
      attempt(createStudent().id, quiz.id, 1, true);

      const { quizzes } = getCourseBreakdown(base.course.id);

      expect(quizzes).toMatchObject([
        { attemptedCount: 0, averageBestScore: null, passRate: null },
      ]);
    });

    it("returns empty breakdowns for a course with no lessons, quizzes or students", () => {
      expect(getCourseBreakdown(base.course.id)).toEqual({
        studentCount: 0,
        modules: [],
        quizzes: [],
      });
    });
  });
});
