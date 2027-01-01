import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Barlow_Condensed } from "next/font/google";

const barlow = Barlow_Condensed({ subsets: ["latin"], weight: ["500", "700", "800"], variable: "--font-barlow" });

export const metadata: Metadata = {
  title: "Deadzone AR",
  description: "A zombie shooter that plays in the room around you, in your phone's browser.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, viewportFit: "cover", themeColor: "#0b1314" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={barlow.variable}><body>{children}</body></html>;
}
