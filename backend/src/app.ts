import { fastify } from "fastify";
import authRoutes from "./modules/auth/auth.routes.js";

const app = fastify();

app.get("/health", async (req, res) => {
    return { message: "okay" };
});

app.register(authRoutes, { prefix: "/auth" });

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
        await app.listen({ port: 3000 });
        console.log("Server is running on http://localhost:3000");
    } catch (err) {
        console.error(err);
        process.exit(1);
    }
};

start();