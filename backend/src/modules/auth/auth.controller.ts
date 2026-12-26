import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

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

    // TODO: hash the password and save the user
    return res.status(201).send({ message: "User registered successfully" });
};

export const loginHandler = async (req: FastifyRequest, res: FastifyReply) => {
    const result = loginBody.safeParse(req.body);
    if (!result.success) {
        return res.status(400).send({ message: z.prettifyError(result.error) });
    }

    // TODO: check the credentials and create a session/token
    return res.send({ message: "User logged in successfully" });
};

export const logoutHandler = async (req: FastifyRequest, res: FastifyReply) => {
    // TODO: clear the session/token
    return res.send({ message: "User logged out successfully" });
};
