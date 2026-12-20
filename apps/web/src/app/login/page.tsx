import { PhoneOtpForm } from "@/components/auth/PhoneOtpForm";

interface LoginPageProps {
  searchParams?: {
    next?: string;
  };
}

export default function LoginPage({ searchParams }: LoginPageProps) {
  const nextPath =
    searchParams?.next && searchParams.next.startsWith("/")
      ? searchParams.next
      : "/dashboard/grid";

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <PhoneOtpForm redirectTo={nextPath} />
    </main>
  );
}
