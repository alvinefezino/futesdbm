"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Compose, Contacts, Gateways, Logs, Overview } from "./icons";

const TABS = [
  { href: "/", label: "Overview", Icon: Overview },
  { href: "/contacts", label: "Contacts", Icon: Contacts },
  { href: "/compose", label: "Compose", Icon: Compose },
  { href: "/sms", label: "SMS", Icon: Compose },
  { href: "/logs", label: "Logs", Icon: Logs },
  { href: "/gateways", label: "Gateways", Icon: Gateways },
];

export default function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main">
      {TABS.map(({ href, label, Icon }) => {
        const on = href === "/" ? path === "/" : path.startsWith(href);
        return <Link key={href} href={href} aria-current={on ? "page" : undefined}><Icon /><span>{label}</span></Link>;
      })}
    </nav>
  );
}
