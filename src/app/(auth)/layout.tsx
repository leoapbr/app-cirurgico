import { PublicShell } from "@/components/team-board";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return <PublicShell>{children}</PublicShell>;
}
