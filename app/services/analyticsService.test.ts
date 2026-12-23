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
import { getInstructorOverview } from "./analyticsService";
import { createPurchase, createTeamPurchase } from "./purchaseService";
import { redeemCoupon } from "./couponService";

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

describe("analyticsService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  describe("getInstructorOverview", () => {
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

      expect(getInstructorOverview(newcomer.id)).toEqual({
        hasCourses: false,
        studentCount: 0,
        revenue: 0,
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
  });
});
