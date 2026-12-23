import { Link, isRouteErrorResponse } from "react-router";
import {
  AlertTriangle,
  CircleCheck,
  ClipboardCheck,
  DollarSign,
  GraduationCap,
  Plus,
  Star,
  Users,
} from "lucide-react";
import type { Route } from "./+types/instructor.analytics";
import { CourseStatusBadge } from "~/components/course-status-badge";
import { MonthlyBarChart } from "~/components/monthly-bar-chart";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { requireInstructor } from "~/lib/access.server";
import { formatRate, formatRevenue } from "~/lib/utils";
import { getInstructorOverview } from "~/services/analyticsService";

export function meta() {
  return [
    { title: "Analytics — Cadence" },
    { name: "description", content: "See how your courses are doing" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { userId } = await requireInstructor(request);

  return getInstructorOverview(userId);
}

function formatAverageRating(average: number | null) {
  return average === null ? "—" : average.toFixed(1);
}

function StatCard({
  label,
  value,
  detail,
  icon,
}: {
  label: string;
  value: string;
  detail?: string;
  icon: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex items-center justify-between text-sm text-muted-foreground">
        <h2 className="font-medium">{label}</h2>
        {icon}
      </CardHeader>
      <CardContent>
        <p className="text-3xl font-bold">{value}</p>
        {detail && (
          <p className="mt-1 text-sm text-muted-foreground">{detail}</p>
        )}
      </CardContent>
    </Card>
  );
}

function CourseTable({
  courses,
}: {
  courses: Route.ComponentProps["loaderData"]["courses"];
}) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50">
            <th scope="col" className="px-4 py-3 text-left font-medium">
              Course
            </th>
            <th scope="col" className="px-4 py-3 text-left font-medium">
              Status
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              Students
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              Revenue
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              Completion rate
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              Average progress
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              Average quiz score
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              Quiz pass rate
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium">
              Rating
            </th>
          </tr>
        </thead>
        <tbody>
          {courses.map((course) => (
            <tr key={course.id} className="border-b last:border-0">
              <th scope="row" className="px-4 py-3 text-left font-medium">
                <Link
                  to={`/instructor/${course.id}/analytics`}
                  className="hover:underline"
                >
                  {course.title}
                </Link>
              </th>
              <td className="px-4 py-3">
                <CourseStatusBadge status={course.status} />
              </td>
              <td className="px-4 py-3 text-right tabular-nums">
                {course.studentCount}
              </td>
              <td className="px-4 py-3 text-right tabular-nums">
                {formatRevenue(course.revenue)}
              </td>
              <td className="px-4 py-3 text-right tabular-nums">
                {formatRate(course.completionRate)}
              </td>
              <td className="px-4 py-3 text-right tabular-nums">
                {formatRate(course.averageProgress)}
              </td>
              <td className="px-4 py-3 text-right tabular-nums">
                {formatRate(course.averageQuizScore)}
              </td>
              <td className="px-4 py-3 text-right tabular-nums">
                {formatRate(course.quizPassRate)}
              </td>
              <td className="px-4 py-3 text-right tabular-nums">
                {formatAverageRating(course.rating.average)}
                {course.rating.count > 0 && (
                  <span className="text-muted-foreground">
                    {" "}
                    ({course.rating.count})
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function InstructorAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const {
    hasCourses,
    studentCount,
    revenue,
    completionRate,
    averageQuizScore,
    rating,
    months,
    courses,
  } = loaderData;

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      {/* Breadcrumb */}
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">
          Home
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Analytics</span>
      </nav>

      <div className="mb-8">
        <h1 className="text-3xl font-bold">Analytics</h1>
        <p className="mt-1 text-muted-foreground">
          See how your courses are doing
        </p>
      </div>

      {hasCourses ? (
        <>
          <div className="mb-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <StatCard
              label="Students"
              value={String(studentCount)}
              icon={<Users className="size-4" />}
            />
            <StatCard
              label="Revenue"
              value={formatRevenue(revenue)}
              icon={<DollarSign className="size-4" />}
            />
            <StatCard
              label="Completion rate"
              value={formatRate(completionRate)}
              icon={<CircleCheck className="size-4" />}
            />
            <StatCard
              label="Average quiz score"
              value={formatRate(averageQuizScore)}
              icon={<ClipboardCheck className="size-4" />}
            />
            <StatCard
              label="Average rating"
              value={formatAverageRating(rating.average)}
              detail={`${rating.count} ${rating.count === 1 ? "rating" : "ratings"}`}
              icon={<Star className="size-4" />}
            />
          </div>

          <div className="mb-8 grid gap-6 lg:grid-cols-2">
            <MonthlyBarChart
              title="Monthly revenue"
              data={months.map((m) => ({ month: m.month, value: m.revenue }))}
              formatValue={formatRevenue}
            />
            <MonthlyBarChart
              title="Monthly new enrollments"
              data={months.map((m) => ({
                month: m.month,
                value: m.enrollments,
              }))}
            />
          </div>

          <h2 className="mb-4 text-xl font-semibold">Courses</h2>
          {courses.length > 0 ? (
            <CourseTable courses={courses} />
          ) : (
            <p className="text-sm text-muted-foreground">
              Your draft courses will appear here once they are published or
              have students or purchases.
            </p>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <GraduationCap className="mb-4 size-12 text-muted-foreground/50" />
          <h2 className="text-lg font-medium">No courses yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Create your first course to start seeing analytics.
          </p>
          <Button asChild className="mt-4">
            <Link to="/instructor/new">
              <Plus className="mr-2 size-4" />
              Create Course
            </Link>
          </Button>
        </div>
      )}
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading your analytics.";

  if (isRouteErrorResponse(error)) {
    message = typeof error.data === "string" ? error.data : error.statusText;
    if (error.status === 401) {
      title = "Sign in required";
    } else if (error.status === 403) {
      title = "Access denied";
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
