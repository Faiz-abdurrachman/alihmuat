import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-jakarta-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "AlihMuat — Kendali Alih Muatan Pangan Segar Berbasis Agen AI",
  description:
    "Sistem kendali agen AI human-in-the-loop untuk koperasi dan distributor pangan segar Indonesia: cuaca real-time, kurva susut Q10, pencocokan pembeli koridor, dan bagi hasil petani transparan.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#F4F5F2",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="id"
      className={`${plusJakartaSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-[var(--surface-ground)] text-[var(--ink-primary)] font-sans selection:bg-[#0F6E4A]/15 selection:text-[#0B4A31]">
        {children}
      </body>
    </html>
  );
}
