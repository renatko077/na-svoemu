FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json server.js ./
COPY data ./data
COPY public ./public
CMD ["node", "server.js"]
