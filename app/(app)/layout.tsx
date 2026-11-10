import Link from "next/link";
import Nav from "@/components/Nav";
import ThemeToggle from "@/components/ThemeToggle";
import { LogOut, Plus } from "@/components/icons";
import { logout } from "@/actions/auth";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="shell">
      <header className="bar">
        <span className="brand">futes.edu.ng</span>
        <Nav />
        <div className="actions">
          <ThemeToggle />
          <Link className="btn pri" href="/contacts/new" aria-label="Add stakeholder"><Plus /><span className="hide-sm">Add Stakeholder</span></Link>
          <form action={logout}><button className="btn" aria-label="Sign out"><LogOut /><span className="hide-sm">Sign out</span></button></form>
        </div>
      </header>
      <div>
        <main className="wrap">{children}</main>
        <footer><div className="wrap"><strong style={{ color: "var(--text)" }}>futes.edu.ng DBMS</strong> . Federal University of Technology . Institutional Stakeholder Registry and Broadcast Portal</div></footer>
      </div>
    </div>
  );
}
