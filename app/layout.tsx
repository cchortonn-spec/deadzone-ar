import "./globals.css";
import type { Metadata, Viewport } from "next";
export const metadata: Metadata = { title: "Deadzone AR" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, viewportFit: "cover" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
