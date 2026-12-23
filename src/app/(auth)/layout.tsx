import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { NO_INDEX } from "@/lib/site";

export const metadata = { robots: NO_INDEX };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center px-5 py-12">
      <div className="w-full max-w-sm">
        <Link href="/" className="h-display mb-6 block text-center text-2xl">
          {BRAND.name}
        </Link>
        <div className="panel p-6">{children}</div>
      </div>
    </main>
  );
}
