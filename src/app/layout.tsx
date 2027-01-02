import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import AdSenseScript from "@/components/AdSenseScript";
import { ADSENSE_CLIENT } from "@/lib/adsense";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "One Globe (OG) — Custom Sportswear & Apparel",
    template: "%s — One Globe (OG)",
  },
  description:
    "One Globe designs and manufactures custom sportswear and apparel: 1,000+ designs, fabric choices, small orders, and a sample before every bulk order.",
  // Lets Google AdSense confirm this site belongs to the account.
  other: { "google-adsense-account": ADSENSE_CLIENT },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-white text-ink">
        <AdSenseScript />
        <Navbar />
        <main className="flex-1">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
