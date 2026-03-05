#!/bin/bash
set -e

echo "╔══════════════════════════════════════════╗"
echo "║      SDI Nutanix VM Manager              ║"
echo "║      Local Development Server            ║"
echo "╚══════════════════════════════════════════╝"
echo ""

# ── Check API key ────────────────────────────────────────────────────────────
if [ -z "$OPENROUTER_API_KEY" ] && [ -z "$ANTHROPIC_API_KEY" ]; then
  echo "⚠️  Warning: No LLM API key found. AI features require one of:"
  echo "   export OPENROUTER_API_KEY=sk-or-v1-...  (recommended, free tier available)"
  echo "   export ANTHROPIC_API_KEY=sk-ant-..."
  echo ""
fi

# ── Backend setup ────────────────────────────────────────────────────────────
echo "Starting backend..."
cd backend

if [ ! -d "venv" ]; then
  python3 -m venv venv
fi
source venv/bin/activate
pip install -q -r requirements.txt

# Create .env from example if missing
if [ ! -f ".env" ]; then
  cp .env.example .env
  # Generate a unique SECRET_KEY so JWT tokens are secure
  SECRET=$(python3 -c "import secrets; print(secrets.token_hex(32))" 2>/dev/null || openssl rand -hex 32)
  if [[ "$(uname)" == "Darwin" ]]; then
    sed -i '' "s/change-me-in-production/${SECRET}/" .env
  else
    sed -i "s/change-me-in-production/${SECRET}/" .env
  fi
  echo "✓  .env created with a fresh SECRET_KEY"
fi

uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload &
BACKEND_PID=$!

# ── Frontend setup ───────────────────────────────────────────────────────────
cd ../frontend
echo "Starting frontend..."
npm install --silent
npm run dev &
FRONTEND_PID=$!

echo ""
echo "✅ Application started!"
echo "   Frontend : http://localhost:5173"
echo "   Backend  : http://localhost:8000"
echo "   API Docs : http://localhost:8000/docs"
echo ""
echo "   Default login: admin / Admin@SDI2024!"
echo "   (You will be prompted to change the password on first login)"
echo ""
echo "Press Ctrl+C to stop all services."

trap "kill $BACKEND_PID $FRONTEND_PID 2>/dev/null; exit" SIGINT SIGTERM
wait
