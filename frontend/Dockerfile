# ============ Stage 1: build the Angular app (Node.js) ============
FROM node:22-alpine AS build
WORKDIR /app
# Install exactly the versions in package-lock.json (cached unless dependencies change)
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
# Copy the source code and build the optimised production bundle
COPY . .
RUN npx ng build --configuration production

# ============ Stage 2: serve the built files with Nginx (small and fast) ============
FROM nginx:1.27-alpine
# Our Nginx settings: serve the app and forward /api/... to the PHP container
COPY nginx.conf /etc/nginx/conf.d/default.conf
# Only the compiled HTML/JS/CSS goes into the final image (no Node.js, no source code)
COPY --from=build /app/dist/certihr/browser /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=20s --timeout=5s --retries=5 CMD wget -qO- http://127.0.0.1/ > /dev/null || exit 1
