import { data, isRouteErrorResponse, Link } from "react-router";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import type { Route } from "./+types/instructor.$courseId.analytics";
import { CourseStatusBadge } from "~/components/course-status-badge";
import { StudentList } from "~/components/student-list";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { requireInstructor } from "~/lib/access.server";
import { formatRate } from "~/lib/utils";
import {
  getCourseBreakdown,
  getCourseStudentList,
  type CourseBreakdown,
} from "~/services/analyticsService";
import { getCourseById } from "~/services/courseService";

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.course.title ?? "Course";
  return [
    { title: `Analytics: ${title} — Cadence` },
    { name: "description", content: `See how students are doing in ${title}` },
  ];
}

export async function loader({ params, request }: Route.LoaderArgs) {
  const { userId } = await requireInstructor(request);

  const courseId = parseInt(params.courseId, 10);
  if (isNaN(courseId)) {
    throw data("Invalid course ID.", { status: 400 });
  }

  const course = getCourseById(courseId);
  if (!course) {
    throw data("Course not found.", { status: 404 });
  }

  if (course.instructorId !== userId) {
    throw data("You can only view analytics for your own courses.", {
      status: 403,
    });
  }

  return {
    course: { id: course.id, title: course.title, status: course.status },
    breakdown: getCourseBreakdown(courseId),
    studentList: getCourseStudentList(courseId),
  };
}

function EmptyMessage({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="py-8 text-center text-muted-foreground">
        {children}
      </CardContent>
    </Card>
  );
}

function LessonBreakdown({
  modules,
  studentCount,
}: Pick<CourseBreakdown, "modules" | "studentCount">) {
  return (
    <div className="space-y-6">
      {modules.map((module) => (
        // relative keeps the sr-only header inside the page's scroll area
        <div
          key={module.id}
          className="relative overflow-x-auto rounded-lg border"
        >
          <table className="w-full table-fixed text-sm">
            <caption className="border-b bg-muted/50 px-4 py-3 text-left font-semibold">
              {module.title}
            </caption>
            <thead className="sr-only">
              <tr>
                <th scope="col">Lesson</th>
                <th scope="col">Completed by</th>
              </tr>
            </thead>
            <tbody>
              {module.lessons.map((lesson) => (
                <tr key={lesson.id} className="border-b last:border-0">
                  <th scope="row" className="px-4 py-3 text-left font-normal">
                    {lesson.title}
                  </th>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className="h-2 min-w-12 flex-1 rounded-full bg-muted">
                        <div
                          className="h-2 rounded-full bg-primary"
                          style={{
                            width: `${(lesson.completionRate ?? 0) * 100}%`,
                          }}
                        />
                      </div>
                      <span className="w-10 text-right font-medium tabular-nums">
                        {formatRate(lesson.completionRate)}
                      </span>
                      <span className="w-20 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                        {lesson.completedCount} of {studentCount}
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

function QuizTable({ quizzes }: Pick<CourseBreakdown, "quizzes">) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50">
            <th scope="col" className="px-4 py-3 text-left font-medium">
              Quiz
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              Students attempted
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              Average best score
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              Pass rate
            </th>
          </tr>
        </thead>
        <tbody>
          {quizzes.map((quiz) => (
            <tr key={quiz.quizId} className="border-b last:border-0">
              <th scope="row" className="px-4 py-3 text-left font-medium">
                {quiz.quizTitle}
                <span className="block text-xs font-normal text-muted-foreground">
                  {quiz.lessonTitle}
                </span>
              </th>
              <td className="px-4 py-3 text-right tabular-nums">
                {quiz.attemptedCount}
              </td>
              <td className="px-4 py-3 text-right tabular-nums">
                {formatRate(quiz.averageBestScore)}
              </td>
              <td className="px-4 py-3 text-right tabular-nums">
                {formatRate(quiz.passRate)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function InstructorCourseAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const { course, breakdown, studentList } = loaderData;

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      {/* Breadcrumb */}
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/instructor/analytics" className="hover:text-foreground">
          Analytics
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">{course.title}</span>
      </nav>

      <Link
        to="/instructor/analytics"
        className="mb-4 inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="mr-1 size-4" />
        Back to Analytics
      </Link>

      <div className="mb-8">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-bold">{course.title}</h1>
          <CourseStatusBadge status={course.status} />
        </div>
        <p className="mt-1 text-muted-foreground">
          See where students drop off and how each one is doing
        </p>
      </div>

      <section className="mb-10">
        <h2 className="text-xl font-semibold">Lessons</h2>
        <p className="mb-4 mt-1 text-sm text-muted-foreground">
          Share of enrolled students who completed each lesson
        </p>
        {breakdown.modules.length > 0 ? (
          <LessonBreakdown
            modules={breakdown.modules}
            studentCount={breakdown.studentCount}
          />
        ) : (
          <EmptyMessage>This course has no lessons yet.</EmptyMessage>
        )}
      </section>

      <section className="mb-10">
        <h2 className="text-xl font-semibold">Quizzes</h2>
        <p className="mb-4 mt-1 text-sm text-muted-foreground">
          Based on each student&apos;s best attempt
        </p>
        {breakdown.quizzes.length > 0 ? (
          <QuizTable quizzes={breakdown.quizzes} />
        ) : (
          <EmptyMessage>This course has no quizzes yet.</EmptyMessage>
        )}
      </section>

      {/* My Courses links to this id */}
      <section id="students" className="scroll-mt-6">
        <h2 className="mb-4 text-xl font-semibold">Students</h2>
        <StudentList {...studentList} />
      </section>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading course analytics.";

  if (isRouteErrorResponse(error)) {
    message = typeof error.data === "string" ? error.data : error.statusText;
    if (error.status === 401) {
      title = "Sign in required";
    } else if (error.status === 403) {
      title = "Access denied";
    } else if (error.status === 404) {
      title = "Course not found";
    } else {
      title = `Error ${error.status}`;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <Button asChild variant="outline">
            <Link to="/courses">Browse Courses</Link>
          </Button>
          <Button asChild>
            <Link to="/">Go Home</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
