/**
 * Authorization: guild membership and an explicit user allowlist.
 *
 * There is no role-based trust and no "admin" shortcut. Direct messages are
 * rejected because they carry no guild id.
 *
 * @param {object} input
 * @param {any} input.interaction
 * @param {Readonly<{ discord: { guildId: string, allowedUserIds: readonly string[] } }>} input.config
 * @returns {{ ok: true, userId: string, guildId: string } | { ok: false, reason: string }}
 */
export function authorizeInteraction({ interaction, config }) {
  if (!interaction || typeof interaction !== 'object') return { ok: false, reason: 'malformed' };

  const guildId = typeof interaction.guild_id === 'string' ? interaction.guild_id : null;
  if (!guildId) return { ok: false, reason: 'direct_message' };
  if (guildId !== config.discord.guildId) return { ok: false, reason: 'wrong_guild' };

  const memberUser = interaction.member && typeof interaction.member === 'object' ? interaction.member.user : null;
  const user = memberUser && typeof memberUser === 'object' ? memberUser : interaction.user;
  const userId = user && typeof user === 'object' && typeof user.id === 'string' ? user.id : null;
  if (!userId) return { ok: false, reason: 'missing_user' };

  if (!config.discord.allowedUserIds.includes(userId)) {
    return { ok: false, reason: 'user_not_allowed' };
  }

  return { ok: true, userId, guildId };
}
