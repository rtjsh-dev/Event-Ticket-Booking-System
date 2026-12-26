import type { FastifyInstance } from 'fastify'
import { registerHandler, loginHandler, logoutHandler } from './auth.controller.js'

export default async function authRoutes(app: FastifyInstance) {
  app.post('/register', registerHandler)
  app.post('/login', loginHandler)
  app.delete('/logout', logoutHandler)
}
