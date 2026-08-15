require('dotenv').config();

const {
    Client,
    GatewayIntentBits,
    Events,
    AuditLogEvent,
    EmbedBuilder,
    PermissionFlagsBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle
} = require('discord.js');

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.GuildBans,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMessageReactions
    ],
    allowedMentions: { parse: [], users: [], roles: [], repliedUser: false }
});

const roleCache = new Map();
const userMessageMap = new Map();

const dailyStats = {
    preventedActions: 0,
    punishedUsers: 0,
    kickedBots: 0,
    spammersMuted: 0
};

const SAFE_ROLE_NAMES = ['news', 'girl', 'بنت', 'اخبار', 'اشعارات الأخبار', 'إشعارات الأخبار'];
const HARDCODED_SAFE_ROLES = new Set([
    '1534894674136006758', '1534894673104081070', '1534894664321335416',
    '1534894681106677965', '1534894679546658939', '1534894678154022922',
    '1534894677214625802', '1535703300501147709', '1534894693148786778',
    '1534894691315875860', '1534894690032156783', '1534894688899698859',
    '1534894687737876481', '1534894686316003459'
]);

const PRIMARY_OWNER = process.env.OWNER_ID ? process.env.OWNER_ID.trim() : null;
const EXTRA_OWNERS = new Set(
    process.env.EXTRA_OWNERS 
        ? process.env.EXTRA_OWNERS.split(',').map(id => id.trim()).filter(Boolean) 
        : []
);

client.once(Events.ClientReady, async () => {
    console.log(`✅ تم تشغيل البوت بسرعة فائقة: ${client.user.tag}`);
    
    client.guilds.cache.forEach(guild => {
        guild.roles.cache.forEach(role => {
            roleCache.set(role.id, {
                name: role.name,
                color: role.color,
                hoist: role.hoist,
                permissions: role.permissions.bitfield,
                mentionable: role.mentionable,
                position: role.position
            });
        });
    });

    setInterval(() => sendDailySecurityReport(), 24 * 60 * 60 * 1000);
});

function isTrusted(executor, guild) {
    if (!executor || executor.bot) return true; 
    if (executor.id === guild.ownerId || executor.id === PRIMARY_OWNER) return true;
    return EXTRA_OWNERS.has(executor.id);
}

async function fetchEvidenceData(guild, executor) {
    let lastMessageInfo = "لم يتم العثور على رسائل حديثة";
    try {
        for (const [_, channel] of guild.channels.cache) {
            if (channel.isTextBased() && channel.permissionsFor(guild.members.me)?.has('ReadMessageHistory')) {
                const messages = await channel.messages.fetch({ limit: 5 }).catch(() => null);
                const userMsg = messages?.find(m => m.author.id === executor.id);
                if (userMsg) {
                    lastMessageInfo = `"${userMsg.content || '[محتوى وسائط/صورة]'}" (في روم <#${channel.id}>)`;
                    break;
                }
            }
        }
    } catch (err) {}
    return { lastMessageInfo };
}

async function punishAndLog(guild, executor, actionDescription, isRestored = false, threatLevel = '🟠 متوسط') {
    if (!executor || isTrusted(executor, guild)) return;

    dailyStats.preventedActions++;
    dailyStats.punishedUsers++;

    const incidentCode = `INC-${Math.floor(1000 + Math.random() * 9000)}`;
    let removedRolesCount = 0;

    try {
        const member = await guild.members.fetch(executor.id).catch(() => null);
        if (member) {
            const mukhribRoleIds = new Set(
                process.env.MUKHRIB_ROLE_ID 
                    ? process.env.MUKHRIB_ROLE_ID.split(',').map(id => id.trim()).filter(Boolean) 
                    : []
            );
            const mukhribRole = guild.roles.cache.find(r => r.name === 'مخرب' || mukhribRoleIds.has(r.id));

            const rolesToRemove = member.roles.cache.filter(r => r.id !== guild.id && (!mukhribRole || r.id !== mukhribRole.id) && !r.managed);
            removedRolesCount = rolesToRemove.size;

            if (rolesToRemove.size > 0) {
                await member.roles.remove(rolesToRemove, 'تخريب السيرفر - نظام الحماية الفوري').catch(() => null);
            }

            if (mukhribRole) {
                await member.roles.add(mukhribRole.id, 'إضافة رتبة العقاب').catch(() => null);
            }
        }
    } catch (err) {
        console.error(`❌ تعذر تطبيق العقوبة:`, err.message);
    }

    executor.send('لا تخرب يا حبيبي سايكو بيزعلك ترا').catch(() => null);

    const logChannelIds = process.env.LOG_CHANNEL_ID ? process.env.LOG_CHANNEL_ID.split(',').map(id => id.trim()) : [];
    const channel = guild.channels.cache.find(c => c.name === 'protection-log' || logChannelIds.includes(c.id));
    if (!channel) return;

    const memberObj = await guild.members.fetch(executor.id).catch(() => null);
    const { lastMessageInfo } = await fetchEvidenceData(guild, executor);

    const accountAgeDays = Math.floor((Date.now() - executor.createdTimestamp) / (1000 * 60 * 60 * 24));
    const riskBadge = accountAgeDays < 30 ? '⚠️ حساب حديث' : '🛡️ حساب قديم';

    // تم الاستغناء عن الـ presence لتجنب أي مشاكل صلاحيات
    const deviceStatus = '⚫ غير متاح (بدون صلاحية Presence)';

    const serverStatus = `👥 الأعضاء: **${guild.memberCount}** | 📁 الرومات: **${guild.channels.cache.size}** | 🎭 الرتب: **${guild.roles.cache.size}**`;

    const createdAt = `<t:${Math.floor(executor.createdTimestamp / 1000)}:R>`;
    const joinedAt = memberObj?.joinedTimestamp ? `<t:${Math.floor(memberObj.joinedTimestamp / 1000)}:R>` : 'غير معروف';

    const logEmbed = new EmbedBuilder()
        .setColor('#ED4245')
        .setTitle(`🚨 تنبيه حماية عاجل! | [${incidentCode}]`)
        .setThumbnail(executor.displayAvatarURL({ dynamic: true }))
        .addFields(
            { name: '👤 المتسبب بالتخريب:', value: `<@${executor.id}> (\`${executor.tag}\`)\n🆔 \`${executor.id}\``, inline: false },
            { name: '⚠️ التهديد:', value: threatLevel, inline: true },
            { name: '💻 منصة الدخول:', value: deviceStatus, inline: true },
            { name: '🔄 الاسترجاع:', value: isRestored ? '✅ تم الحذف التلقائي' : '⚠️ لم يتطلب', inline: true },
            { name: '📝 الإجراء المخالف:', value: actionDescription, inline: false },
            { name: '🛡️ العقاب المطبق:', value: `تم تجريده من **${removedRolesCount}** رتبة وإعطاؤه رتبة المخرب!`, inline: false },
            { name: '📅 إنشاء الحساب:', value: `${createdAt} (${riskBadge})`, inline: true },
            { name: '📥 الانضمام:', value: joinedAt, inline: true },
            { name: '💬 آخر رسالة رُصدت:', value: lastMessageInfo, inline: false },
            { name: '📊 حالة السيرفر الحالية (أمان):', value: serverStatus, inline: false }
        )
        .setTimestamp()
        .setFooter({ text: `${guild.name} • Incident ID: ${incidentCode}`, iconURL: guild.iconURL() });

    const actionButtons = new ActionRowBuilder()
        .addComponents(
            new ButtonBuilder()
                .setCustomId(`unpunish_${executor.id}`)
                .setLabel('فك العقاب (خطأ)')
                .setStyle(ButtonStyle.Success)
                .setEmoji('🟢'),
            new ButtonBuilder()
                .setCustomId(`ban_${executor.id}`)
                .setLabel('حظر نهائي')
                .setStyle(ButtonStyle.Danger)
                .setEmoji('🔨')
        );

    await channel.send({
        content: `⚠️ **محاولة تخريب تم رصدها والتصدي لها!**`,
        embeds: [logEmbed],
        components: [actionButtons],
        allowedMentions: { parse: [] }
    }).catch(console.error);
}

client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton()) return;

    if (!isTrusted(interaction.user, interaction.guild)) {
        return interaction.reply({ content: '❌ لا تملك صلاحية (المالكين فقط) لاستخدام هذه الأزرار!', ephemeral: true });
    }

    const [action, targetId] = interaction.customId.split('_');
    if (!['unpunish', 'ban'].includes(action)) return;

    const targetMember = await interaction.guild.members.fetch(targetId).catch(() => null);

    if (action === 'ban') {
        if (!targetMember) return interaction.reply({ content: '⚠️ العضو غادر السيرفر أو غير موجود.', ephemeral: true });
        
        await targetMember.ban({ reason: `طلب حظر نهائي من اللوج بواسطة: ${interaction.user.tag}` }).catch(() => null);
        interaction.reply({ content: `✅ تم حظر المخرب <@${targetId}> نهائياً من السيرفر! 🔨`, ephemeral: true });
    } 
    else if (action === 'unpunish') {
        if (!targetMember) return interaction.reply({ content: '⚠️ العضو غادر السيرفر أو غير موجود.', ephemeral: true });
        
        const mukhribRoleIds = new Set(
            process.env.MUKHRIB_ROLE_ID 
                ? process.env.MUKHRIB_ROLE_ID.split(',').map(id => id.trim()).filter(Boolean) 
                : []
        );
        const mukhribRole = interaction.guild.roles.cache.find(r => r.name === 'مخرب' || mukhribRoleIds.has(r.id));
        
        if (mukhribRole && targetMember.roles.cache.has(mukhribRole.id)) {
            await targetMember.roles.remove(mukhribRole.id, 'إلغاء عقوبة بواسطة الإدارة').catch(() => null);
        }
        
        interaction.reply({ content: `🟢 تم سحب رتبة المخرب من <@${targetId}> بنجاح. (يرجى إرجاع رتبه الأساسية يدوياً إن استلزم الأمر)`, ephemeral: true });
    }
});

async function sendDailySecurityReport() {
    client.guilds.cache.forEach(async (guild) => {
        const logChannelIds = process.env.LOG_CHANNEL_ID ? process.env.LOG_CHANNEL_ID.split(',').map(id => id.trim()) : [];
        const channel = guild.channels.cache.find(c => c.name === 'protection-log' || logChannelIds.includes(c.id));
        if (!channel) return;

        const reportEmbed = new EmbedBuilder()
            .setColor('#57F287')
            .setTitle('📊 التقرير اليومي لنظام الحماية')
            .addFields(
                { name: '🛡️ محاولات تخريب تم إحباطها:', value: `\`${dailyStats.preventedActions}\``, inline: true },
                { name: '👤 مخربين تم معاقبتهم:', value: `\`${dailyStats.punishedUsers}\``, inline: true },
                { name: '🤖 بوتات مطرودة:', value: `\`${dailyStats.kickedBots}\``, inline: true },
                { name: '🤐 أعضاء تم إسكاتهم (Anti-Spam):', value: `\`${dailyStats.spammersMuted}\``, inline: true }
            )
            .setTimestamp()
            .setFooter({ text: `${guild.name} • التقرير اليومي التلقائي`, iconURL: guild.iconURL() });

        await channel.send({ embeds: [reportEmbed] }).catch(() => null);

        dailyStats.preventedActions = 0;
        dailyStats.punishedUsers = 0;
        dailyStats.kickedBots = 0;
        dailyStats.spammersMuted = 0;
    });
}

client.on(Events.MessageCreate, async (message) => {
    if (!message.guild || message.author.bot || isTrusted(message.author, message.guild)) return;

    const userId = message.author.id;
    const now = Date.now();

    if (!userMessageMap.has(userId)) userMessageMap.set(userId, []);

    const userLog = userMessageMap.get(userId);
    userLog.push({ timestamp: now, message });

    const recentMessages = userLog.filter(m => now - m.timestamp <= 3000);
    userMessageMap.set(userId, recentMessages);

    if (recentMessages.length >= 5) {
        userMessageMap.delete(userId);
        dailyStats.spammersMuted++;

        const channelMessages = recentMessages.map(m => m.message);
        message.channel.bulkDelete(channelMessages).catch(() => null);

        const member = await message.guild.members.fetch(userId).catch(() => null);
        if (member && member.moderatable) {
            await member.timeout(60 * 60 * 1000, 'Anti-Spam').catch(() => null);
        }
    }
});

client.on(Events.GuildMemberAdd, async (member) => {
    if (!member.user.bot) return;

    const guild = member.guild;
    const auditLogs = await guild.fetchAuditLogs({ type: AuditLogEvent.BotAdd, limit: 1 }).catch(() => null);
    const entry = auditLogs?.entries.first();

    if (!entry || entry.target.id !== member.id) return;

    if (!isTrusted(entry.executor, guild)) {
        dailyStats.kickedBots++;
        await member.kick('حماية: بوت غير مصرح').catch(() => null);
        punishAndLog(guild, entry.executor, `قام بإدخال بوت غير مصرح به (<@${member.id}>)!`, true, '🔴 حرج');
    }
});

client.on(Events.RoleCreate, async (role) => {
    const guild = role.guild;
    const auditLogs = await guild.fetchAuditLogs({ type: AuditLogEvent.RoleCreate, limit: 1 }).catch(() => null);
    const entry = auditLogs?.entries.first();

    if (!entry || (Date.now() - entry.createdTimestamp) > 10000 || entry.target.id !== role.id) return;
    if (isTrusted(entry.executor, guild)) return;

    role.delete('نظام الحماية: إنشاء رتبة بدون تصريح').catch(() => null);
    punishAndLog(guild, entry.executor, `أنشأ رتبة جديدة (**${role.name}**) بدون تصريح!`, true, '🟠 متوسط');
});

client.on(Events.RoleDelete, async (role) => {
    const guild = role.guild;
    const auditLogs = await guild.fetchAuditLogs({ type: AuditLogEvent.RoleDelete, limit: 1 }).catch(() => null);
    const entry = auditLogs?.entries.first();

    if (!entry || (Date.now() - entry.createdTimestamp) > 10000 || entry.target.id !== role.id) return;
    if (isTrusted(entry.executor, guild)) return;

    const cachedRole = roleCache.get(role.id);
    if (cachedRole) {
        guild.roles.create({
            name: cachedRole.name,
            color: cachedRole.color,
            hoist: cachedRole.hoist,
            permissions: cachedRole.permissions,
            position: cachedRole.position,
            reason: 'استرجاع تلقائي'
        }).catch(() => null);
    }
    roleCache.delete(role.id);
    punishAndLog(guild, entry.executor, `حذف رتبة (**${role.name}**)`, true, '🔴 حرج');
});

client.on(Events.ChannelCreate, async (channel) => {
    const guild = channel.guild;
    const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.ChannelCreate, limit: 1 }).catch(() => null);
    const entry = logs?.entries.first();

    if (!entry || (Date.now() - entry.createdTimestamp) > 10000 || entry.target.id !== channel.id) return;
    if (isTrusted(entry.executor, guild)) return;

    channel.delete('حماية تلقائية').catch(() => null);
    punishAndLog(guild, entry.executor, `أنشأ روم جديدة باسم (**${channel.name}**) بدون تصريح!`, true, '🟠 متوسط');
});

client.on(Events.ChannelDelete, async (channel) => {
    const guild = channel.guild;
    const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.ChannelDelete, limit: 1 }).catch(() => null);
    const entry = logs?.entries.first();

    if (!entry || (Date.now() - entry.createdTimestamp) > 10000 || entry.target.id !== channel.id) return;
    if (isTrusted(entry.executor, guild)) return;

    punishAndLog(guild, entry.executor, `حذف روم (**${channel.name}**)`, true, '🔴 حرج');

    guild.channels.create({
        name: channel.name,
        type: channel.type,
        topic: channel.topic,
        parent: channel.parentId,
        position: channel.position,
        reason: 'استرجاع تلقائي'
    }).catch(() => null);
});

client.on(Events.GuildBanAdd, async (ban) => {
    const guild = ban.guild;
    const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberBanAdd, limit: 1 }).catch(() => null);
    const entry = logs?.entries.first();

    if (!entry || (Date.now() - entry.createdTimestamp) > 10000 || entry.target.id !== ban.user.id) return;
    if (isTrusted(entry.executor, guild)) return;

    guild.bans.remove(ban.user.id, 'إلغاء حظر غير مصرح').catch(() => null);
    punishAndLog(guild, entry.executor, `قام بإعطاء حظر (Ban) للعضو <@${ban.user.id}>`, true, '🔴 حرج');
});

client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
    const guild = newMember.guild;
    const addedRoles = newMember.roles.cache.filter(role => !oldMember.roles.cache.has(role.id));

    if (addedRoles.size === 0) return;

    const envSafeRoles = process.env.SAFE_ROLES 
        ? process.env.SAFE_ROLES.replace(/["']/g, '').split(',').map(id => id.trim()).filter(Boolean)
        : [];

    const safeRoleIds = new Set([...HARDCODED_SAFE_ROLES, ...envSafeRoles]);

    const unsafeAddedRoles = addedRoles.filter(role => {
        const isSafeId = safeRoleIds.has(role.id);
        const isSafeName = SAFE_ROLE_NAMES.some(name => role.name.toLowerCase().includes(name));
        const hasAdmin = role.permissions.has(PermissionFlagsBits.Administrator);

        return hasAdmin && !isSafeId && !isSafeName;
    });

    if (unsafeAddedRoles.size === 0) return; 

    const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberRoleUpdate, limit: 1 }).catch(() => null);
    const entry = logs?.entries.first();

    if (!entry || (Date.now() - entry.createdTimestamp) > 10000 || entry.target.id !== newMember.id) return;
    if (isTrusted(entry.executor, guild)) return;

    for (const [_, role] of unsafeAddedRoles) {
        newMember.roles.remove(role, 'إزالة رتبة أدمن غير مصرحة').catch(() => null);
    }

    punishAndLog(guild, entry.executor, `إضافة رتبة تحتوي على صلاحية أدمن (**${unsafeAddedRoles.map(r => r.name).join(', ')}**) لـ <@${newMember.id}>`, true, '🔴 حرج جداً');
});

client.login(process.env.TOKEN);