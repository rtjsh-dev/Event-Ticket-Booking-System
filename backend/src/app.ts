import "dotenv/config";
import { fastify } from "fastify";
import apiV1 from "./api-v1.js";
import authRoutes from "./modules/auth/auth.routes.js";
import userRoutes from "./modules/users/user.routes.js";
import { prisma } from "./shared/db/prisma.js";

const app = fastify();
app.decorateRequest("authUser", null);
app.addHook("onClose", async () => prisma.$disconnect());

app.get("/health", async (req, res) => {
    return { message: "okay" };
});

app.register(authRoutes, { prefix: "/auth" });
app.register(userRoutes, { prefix: "/users" });
app.register(apiV1, { prefix: "/api/v1" });

// graceful shutdown
const listeners = ['SIGINT', 'SIGTERM']
listeners.forEach((signal) => {
  process.on(signal, async () => {
    await app.close()
    process.exit(0)
  })
})

const start = async () => {
    try {
        const port = Number(process.env.PORT ?? 3000);
        await app.listen({ port, host: "0.0.0.0" });
        console.log(`Server is running on http://localhost:${port}`);
    } catch (err) {
        console.error(err);
        process.exit(1);
    }
};

start();