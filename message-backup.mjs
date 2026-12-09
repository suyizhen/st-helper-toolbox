const key = 'rpFormatBackup';

function stripBackups(value) {
    if (!value || typeof value !== 'object') return;
    for (const name of Object.keys(value)) {
        if (name === key) delete value[name];
        else stripBackups(value[name]);
    }
}

export function createMessageBackup(message, cssRepairEnabled = false) {
    const snapshot = structuredClone(message);
    stripBackups(snapshot);
    return { version: 1, createdAt: new Date().toISOString(), cssRepairEnabled, message: snapshot };
}

export function getMessageBackup(message) {
    const backup = message?.extra?.[key];
    return backup?.version === 1 && typeof backup.message?.mes === 'string' ? backup : null;
}

export function attachMessageBackup(message, backup) {
    message.extra ||= {};
    message.extra[key] = backup;
}

export function restoreMessageBackup(message, backup) {
    const restored = structuredClone(backup.message);
    for (const name of Object.keys(message)) delete message[name];
    Object.assign(message, restored);
    attachMessageBackup(message, backup);
}
