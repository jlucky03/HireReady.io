FROM node:20-alpine

WORKDIR /app

# Production by default: disables the development auth bypass and enables proxy trust.
ENV NODE_ENV=production

COPY package*.json ./

RUN npm install --omit=dev

COPY . .

EXPOSE 5000

CMD ["npm", "start"]