import { redirect } from "next/navigation";

import { WORKSPACE_HOME_ROUTE } from "@/lib/module-switches";

export default function Home() {
  redirect(WORKSPACE_HOME_ROUTE);
}
