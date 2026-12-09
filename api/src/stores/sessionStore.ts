class SessionStore {
    sessions = new Map<string, string>();

    has(sessionId: string): boolean {
        return this.sessions.has(sessionId);
    }

    create(username: string): string {
        const sessionId = crypto.randomUUID();
        this.sessions.set(sessionId, username);
        return sessionId;
    }

    getUser(sessionId: string): string | undefined {
        return this.sessions.get(sessionId);
    }

    remove(sessionId: string): void {
        this.sessions.delete(sessionId);
    }
}

const sessionStore = new SessionStore();
export default sessionStore;