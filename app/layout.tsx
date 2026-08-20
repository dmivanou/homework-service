import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://proveryai-homework.dimaivanov7718.workers.dev"),
  title: "Проверяй — проверка домашних заданий",
  description: "Быстрая проверка домашних заданий с понятным контролем преподавателя.",
  manifest: "/manifest.webmanifest",
  applicationName: "Проверяй",
  themeColor: "#2f695d",
  icons: {
    icon: "/icon-192.png",
    apple: "/icon-192.png",
  },
  openGraph: {
    title: "Проверяй",
    description: "Домашние задания — без рутины",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "Проверяй — домашние задания без рутины" }],
    locale: "ru_RU",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Проверяй",
    description: "Домашние задания — без рутины",
    images: ["/og.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
