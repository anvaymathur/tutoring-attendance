import AdminDashboard from "@/components/AdminDashboard";
import { ORG_NAME } from "@/lib/config";

export const metadata = { title: `Dashboard · ${ORG_NAME}` };

export default function AdminPage() {
  return <AdminDashboard orgName={ORG_NAME} />;
}
