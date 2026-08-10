import { LoginClient } from "./LoginClient";
import { BrandMark } from "@/components/BrandMark";

export const metadata = {
  title: "Log In — AI Career Copilot",
};

export default function LoginPage() {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 selection:bg-blue-100 selection:text-blue-900">
      <header className="px-6 py-5 border-b border-slate-200 bg-white shadow-sm shrink-0 flex items-center">
        <BrandMark />
      </header>
      
      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-100 overflow-hidden">
          <div className="p-8">
            <h1 className="text-2xl font-bold text-slate-900 mb-2">Welcome Back</h1>
            <p className="text-slate-600 mb-8">Sign in with a one-time passcode sent to your email.</p>
            <LoginClient />
          </div>
        </div>
      </main>
    </div>
  );
}
