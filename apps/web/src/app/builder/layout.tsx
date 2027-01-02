import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "ReportFlow — Report Builder",
};

export default function BuilderLayout({ children }: { children: React.ReactNode }) {
  return children;
}
