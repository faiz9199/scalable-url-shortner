# Use Node.js LTS
FROM node:22

# Set working directory
WORKDIR /app

# Copy package.json and package-lock.json
COPY package*.json ./

# Install dependencies
RUN npm install

# Copy the rest of the application
COPY . .

# Expose port (for server)
EXPOSE 3000

# Default command (server). Override in Docker Compose for worker
CMD ["node", "index.js"]
