"use client";

import { usePathname } from "next/navigation";
import { ADSENSE_CLIENT } from "@/lib/adsense";

// Ads load only on browsing pages. Ordering pages (Design Your Shirt, order form,
// Request a Quote / contact, order tracking) and admin pages never load the ad code,
// so competitors can't advertise where customers are ordering.
const AD_PAGES = ["/about", "/design-collection", "/designs", "/fabrics", "/how-it-works", "/products"];

function showsAds(pathname: string) {
  if (pathname === "/") return true;
  return AD_PAGES.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

export default function AdSenseScript() {
  const pathname = usePathname() ?? "";
  if (!showsAds(pathname)) return null;
  // React hoists async scripts into <head> and loads each src only once.
  return (
    <script
      async
      src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`}
      crossOrigin="anonymous"
    />
  );
}
