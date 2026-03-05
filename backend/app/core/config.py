import logging
from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import List

logger = logging.getLogger(__name__)


class Settings(BaseSettings):
    # Groq — primary LLM backend, genuinely free (14,400 req/day)
    GROQ_API_KEY: str = ""
    # Anthropic — secondary option, pay-as-you-go
    ANTHROPIC_API_KEY: str = ""
    # OpenRouter — free fallback (50 req/day shared limit)
    OPENROUTER_API_KEY: str = ""
    SECRET_KEY: str = "dev-secret-key-change-in-production"
    DATABASE_URL: str = "sqlite+aiosqlite:///./vm_manager.db"
    CORS_ORIGINS: str = "http://localhost:5173,http://localhost:3000"
    # Set to False ONLY for self-signed Nutanix certs in dev/lab environments
    NUTANIX_SSL_VERIFY: bool = True
    # JWT token lifetime
    JWT_EXPIRE_HOURS: int = 8
    # Default admin password on first run (user will be forced to change it)
    DEFAULT_ADMIN_PASSWORD: str = "Admin@SDI2024!"

    @property
    def cors_origins_list(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()

# Warn loudly if running with the default secret key
if settings.SECRET_KEY == "dev-secret-key-change-in-production":
    logger.warning(
        "⚠️  SECRET_KEY is set to the default development value. "
        "Generate a strong key with 'openssl rand -hex 32' and set it in .env"
    )
