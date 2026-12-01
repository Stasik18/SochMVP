import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { createSession, verifyPassword } from "@/lib/auth";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body?.username || !body?.password) return NextResponse.json({ error: "Укажи логин и пароль" }, { status: 400 });
  const user = await prisma.user.findUnique({ where: { username: String(body.username).trim() } });
  if (!user || !(await verifyPassword(String(body.password), user.passwordHash))) return NextResponse.json({ error: "Неверный логин или пароль" }, { status: 401 });
  await createSession(user.id);
  return NextResponse.json({ ok: true });
}
