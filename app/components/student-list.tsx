import { Award, Users } from "lucide-react";
import { Card, CardContent } from "~/components/ui/card";
import { cn, formatRate } from "~/lib/utils";
import type {
  CourseStudentList,
  CourseStudentStatus,
} from "~/services/analyticsService";

const GREEN_BADGE =
  "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400";
const BLUE_BADGE =
  "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400";
const GRAY_BADGE =
  "bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-400";
const RED_BADGE = "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400";

const STATUS_BADGES: Record<
  CourseStudentStatus,
  { label: string; className: string }
> = {
  completed: { label: "Completed", className: GREEN_BADGE },
  in_progress: { label: "In Progress", className: BLUE_BADGE },
  not_started: { label: "Not Started", className: GRAY_BADGE },
};

const HEADER_CELL =
  "px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground";

/**
 * A course's students with their progress, status and best quiz scores. Takes
 * the result of getCourseStudentList.
 */
export function StudentList({ students, quizCount }: CourseStudentList) {
  return (
    <>
      <div className="mb-4 flex items-center gap-4 text-sm text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Users className="size-4" />
          {students.length} {students.length === 1 ? "student" : "students"}{" "}
          enrolled
        </span>
        {quizCount > 0 && (
          <span className="flex items-center gap-1.5">
            <Award className="size-4" />
            {quizCount} {quizCount === 1 ? "quiz" : "quizzes"}
          </span>
        )}
      </div>

      {students.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center">
            <Users className="mx-auto mb-3 size-8 text-muted-foreground/50" />
            <p className="text-muted-foreground">
              No students enrolled in this course yet.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <th className={HEADER_CELL}>Student</th>
                    <th className={HEADER_CELL}>Enrolled</th>
                    <th className={HEADER_CELL}>Progress</th>
                    <th className={HEADER_CELL}>Status</th>
                    {quizCount > 0 && (
                      <th className={HEADER_CELL}>Quiz Scores</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {students.map((student) => (
                    <StudentRow
                      key={student.userId}
                      student={student}
                      showQuizScores={quizCount > 0}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function StudentRow({
  student,
  showQuizScores,
}: {
  student: CourseStudentList["students"][number];
  showQuizScores: boolean;
}) {
  // UTC, to match the monthly charts.
  const enrolledDate = new Date(student.enrolledAt).toLocaleDateString(
    "en-US",
    { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }
  );
  const status = STATUS_BADGES[student.status];

  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-4 py-3">
        <p className="text-sm font-medium">{student.name}</p>
        <p className="text-xs text-muted-foreground">{student.email}</p>
      </td>
      <td className="px-4 py-3 text-sm text-muted-foreground">
        {enrolledDate}
      </td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="h-2 w-24 rounded-full bg-muted">
            <div
              className="h-2 rounded-full bg-primary transition-all"
              style={{ width: `${student.progress}%` }}
            />
          </div>
          <span className="text-sm font-medium">{student.progress}%</span>
        </div>
      </td>
      <td className="px-4 py-3">
        <span
          className={cn(
            "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
            status.className
          )}
        >
          {status.label}
        </span>
      </td>
      {showQuizScores && (
        <td className="px-4 py-3">
          <div className="flex flex-wrap gap-2">
            {student.quizScores.map((quiz) => (
              <div
                key={quiz.quizId}
                className="flex items-center gap-1"
                title={`${quiz.quizTitle} (${quiz.lessonTitle})`}
              >
                <QuizScore score={quiz.bestScore} passed={quiz.passed} />
              </div>
            ))}
          </div>
        </td>
      )}
    </tr>
  );
}

function QuizScore({
  score,
  passed,
}: {
  score: number | null;
  passed: boolean | null;
}) {
  if (score === null) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
        passed ? GREEN_BADGE : RED_BADGE
      )}
    >
      {formatRate(score)}
    </span>
  );
}
