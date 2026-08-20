import { getD1 } from "@/db";
import { error, json } from "@/lib/api";
import { tokenHash } from "@/lib/ids";

type Context = { params: Promise<{ token: string }> };
type InviteRow = { inviter_name: string; expires_at: number };

export async function GET(_request: Request, context: Context) {
  const { token } = await context.params;
  const invite = await getD1().prepare(`
    SELECT t.name AS inviter_name, i.expires_at
    FROM teacher_invites i JOIN teachers t ON t.id = i.invited_by
    WHERE i.token_hash = ? AND i.used_at IS NULL AND i.expires_at > ?
    LIMIT 1
  `).bind(await tokenHash(token), Date.now()).first<InviteRow>();
  if (!invite) return error("Приглашение недействительно или уже использовано", 410);
  return json({ invite: { inviterName: invite.inviter_name, expiresAt: invite.expires_at } });
}
