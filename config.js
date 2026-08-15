module.exports = {
    token: process.env.TOKEN,
    clientId: process.env.CLIENT_ID,
    guildIds: process.env.GUILD_ID ? process.env.GUILD_ID.split(',') : [],
    ownerId: process.env.OWNER_ID,
    logChannelIds: process.env.LOG_CHANNEL_ID ? process.env.LOG_CHANNEL_ID.split(',') : [],
    mukhribRoleId: process.env.MUKHRIB_ROLE_ID ? process.env.MUKHRIB_ROLE_ID.split(',') : [],
    extraOwners: process.env.EXTRA_OWNERS ? process.env.EXTRA_OWNERS.split(',') : [],
    allowedRoles: process.env.ALLOWED_ROLES ? process.env.ALLOWED_ROLES.replace(/["']/g, "").split(',') : []
};