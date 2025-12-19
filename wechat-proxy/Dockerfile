FROM node:18-alpine

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm install --production

# Copy source code
COPY src ./src

# Expose port 80 (required by WeChat Cloud Hosting)
EXPOSE 80

# Start the server
CMD ["npm", "start"]
