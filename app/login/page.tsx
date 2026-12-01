import { getCurrentUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import LoginForm from "@/components/login-form";

export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/");
  return <div className="login-page"><div className="login-card"><div className="brand" style={{padding:0}}><span className="brand-mark">S</span> Stock Manager</div><h1>Вход в систему</h1><p className="subtitle" style={{marginBottom:24}}>Войди, чтобы работать со складскими остатками.</p><LoginForm/></div></div>;
}
