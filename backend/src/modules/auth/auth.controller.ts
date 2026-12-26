import type { FastifyReply, FastifyRequest } from "fastify";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";

const scrypt = promisify(scryptCallback);
const users = new Map<string, { username: string; email: string; passwordHash: string }>();
const sessions = new Map<string, string>();

const registerBody = z.strictObject({
    username: z.string(),
    email: z.email(),
    password: z.string().min(6),
});

const loginBody = z
    .strictObject({
        username: z.string().optional(),
        email: z.email().optional(),
        password: z.string().min(6),
    })
    .refine((body) => body.username !== undefined || body.email !== undefined, {
        message: "Username or email is required",
    });

export const registerHandler = async (req: FastifyRequest, res: FastifyReply) => {
    const result = registerBody.safeParse(req.body);
    if (!result.success) {
        return res.status(400).send({ message: z.prettifyError(result.error) });
    }

    const { username, email, password } = result.data;
    const salt = randomBytes(16).toString("hex");
    const derivedKey = (await scrypt(password, salt, 64)) as Buffer;
    users.set(email, { username, email, passwordHash: `${salt}:${derivedKey.toString("hex")}` });
    return res.send({ message: "User registered successfully" });
};

export const loginHandler = async (req: FastifyRequest, res: FastifyReply) => {
    const result = loginBody.safeParse(req.body);
    if (!result.success) {
        return res.status(400).send({ message: z.prettifyError(result.error) });
    }

    const { username, email, password } = result.data;
    const user = email
        ? users.get(email)
        : [...users.values()].find((candidate) => candidate.username === username);

    if (!user) {
        return res.status(401).send({ message: "Invalid credentials" });
    }

    const [salt, storedHash] = user.passwordHash.split(":");
    if (!salt || !storedHash) {
        return res.status(401).send({ message: "Invalid credentials" });
    }

    const derivedKey = (await scrypt(password, salt, 64)) as Buffer;
    const expectedHash = Buffer.from(storedHash, "hex");
    if (derivedKey.length !== expectedHash.length || !timingSafeEqual(derivedKey, expectedHash)) {
        return res.status(401).send({ message: "Invalid credentials" });
    }

    const token = randomBytes(32).toString("hex");
    sessions.set(token, user.email);
    return res.send({ message: "User logged in successfully", token });
};

export const logoutHandler = async (req: FastifyRequest, res: FastifyReply) => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (token) sessions.delete(token);
    return res.send({ message: "User logged out successfully" });
};
