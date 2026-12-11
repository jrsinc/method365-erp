import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";
import { ServiceWorkerRegister } from "@/components/sw-register";

const APP_NAME = "Method365 ERP";

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "Warehouse and inventory for Method365",
  applicationName: APP_NAME,
  appleWebApp: { capable: true, title: "M365 ERP", statusBarStyle: "default" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#0f2c4a" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1a2b" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const envLabel = process.env.NEXT_PUBLIC_ENV_LABEL;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700&display=swap" rel="stylesheet" />
      </head>
      <body className="font-sans antialiased text-base">
        {children}
        {envLabel && (
          <div className="no-print fixed left-1/2 top-0 z-50 -translate-x-1/2 rounded-b-md bg-warn px-3 py-0.5 text-xs font-semibold text-white">{envLabel}</div>
        )}
        <ServiceWorkerRegister />
        <Script id="theme-init" strategy="beforeInteractive">{`try{var t=localStorage.getItem("theme");if(t)document.documentElement.setAttribute("data-theme",t)}catch(e){}`}</Script>
      </body>
    </html>
  );
}
