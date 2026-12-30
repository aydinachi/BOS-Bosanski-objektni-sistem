FROM node:22-bookworm-slim

# C++17 compiler, make, and python3 (used by server.ts for ZIP/VSIX downloads)
RUN apt-get update \
    && apt-get install -y --no-install-recommends g++ make python3 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Node dependencies (keeps tsx for `npm start`)
COPY package.json ./
RUN npm install --no-audit --no-fund

# Copy project source
COPY . .

# Build BOS C++17 compiler & test runner, then verify all 27 tests
RUN make test

# Build React + Monaco frontend into dist/
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
