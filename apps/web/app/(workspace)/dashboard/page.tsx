import { redirect } from "next/navigation";

/** The old Overview is now Today (docs/55 step 2). */
export default function DashboardRoute() {
  redirect("/today");
}
