import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "IAM Enterprise Use Case",
  description: "IAM Enterprise Use Case for Training",
  keywords: ["Next.js", "TypeScript", "Tailwind CSS", "shadcn/ui", "AI development", "React"],
  authors: [{ name: "ManageEngine Team" }],
  icons: {
  icon: "/logo.svg",
  shortcut: "/logo.svg",
  apple: "/logo.svg",
},
  openGraph: {
    title: "IAM Enterprise Use Case",
    description: "IAM Enterprise Use Case for Training",
    url: "https://chat.manageengine.com",
    siteName: "manageengine.com",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "IAM Enterprise Use Case",
    description: "IAM Enterprise Use Case for Training",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {children}
        <Toaster />
      </body>
    </html>
  );
}
