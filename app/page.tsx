import SignInForm from "@/components/SignInForm";
import { ORG_NAME } from "@/lib/config";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center px-4 py-8 sm:py-14">
      <div className="w-full max-w-md">
        <h1 className="text-center text-2xl font-semibold tracking-tight">{ORG_NAME}</h1>
        <p className="mt-1 text-center text-sm text-slate-500">Sign in to today&apos;s session</p>
        <SignInForm />
        <p className="mt-6 text-center text-xs text-slate-400">
          <a href="/admin" className="hover:text-slate-600">Coordinator dashboard</a>
        </p>
      </div>
    </main>
  );
}
