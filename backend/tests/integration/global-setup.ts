import { execFileSync } from "node:child_process";

export default function setup() {
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], { stdio: "inherit" });
}
