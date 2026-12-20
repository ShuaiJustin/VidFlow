"""
数据库配置和连接管理
"""
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import declarative_base
from sqlalchemy.pool import NullPool
from sqlalchemy import text
from pathlib import Path
import logging
from src.core.config_manager import DATA_DIR as APP_DATA_DIR

logger = logging.getLogger(__name__)


def get_data_dir() -> Path:
    APP_DATA_DIR.mkdir(parents=True, exist_ok=True)
    return APP_DATA_DIR


# 创建数据目录
DATA_DIR = get_data_dir()

# 数据库URL
DATABASE_URL = f"sqlite+aiosqlite:///{DATA_DIR}/database.db"

# 创建异步引擎
# SQLite 特定配置：启用 WAL 模式以支持并发读写
engine = create_async_engine(
    DATABASE_URL,
    echo=False,
    connect_args={
        "check_same_thread": False,  # SQLite 允许多线程
        "timeout": 60,  # 60秒超时（给予更多时间）
        "isolation_level": None,  # 自动提交模式，减少锁定时间
    },
    poolclass=NullPool,  # SQLite 使用 NullPool（每次创建新连接）
    pool_pre_ping=True,  # 连接前检查可用性
)

# 创建会话工厂
AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)

# 创建基类
Base = declarative_base()


async def init_database():
    """初始化数据库，创建所有表并启用 WAL 模式"""
    try:
        async with engine.begin() as conn:
            # 设置 UTF-8 编码（确保中文路径正确存储）
            await conn.execute(text("PRAGMA encoding='UTF-8'"))

            # 启用 WAL 模式（Write-Ahead Logging）
            # 允许多个读操作和一个写操作同时进行
            await conn.execute(text("PRAGMA journal_mode=WAL"))
            await conn.execute(text("PRAGMA synchronous=NORMAL"))  # 平衡性能和安全
            await conn.execute(text("PRAGMA busy_timeout=60000"))  # 60秒忙碌超时
            await conn.execute(text("PRAGMA cache_size=-32000"))  # 32MB 缓存
            await conn.execute(text("PRAGMA temp_store=MEMORY"))  # 临时表存储在内存
            await conn.execute(text("PRAGMA mmap_size=268435456"))  # 256MB 内存映射

            # 创建所有表
            await conn.run_sync(Base.metadata.create_all)

            # 旧任务保留原有历史。关闭历史后，仅在任务运行期间保留调度所需的记录。
            columns = await conn.execute(text("PRAGMA table_info(download_tasks)"))
            if "save_history" not in {row[1] for row in columns}:
                await conn.execute(text(
                    "ALTER TABLE download_tasks ADD COLUMN save_history INTEGER NOT NULL DEFAULT 1"
                ))
            await conn.execute(text("""
                CREATE TRIGGER IF NOT EXISTS discard_private_download
                AFTER UPDATE OF status ON download_tasks
                WHEN NEW.save_history = 0 AND NEW.status IN ('completed','failed','cancelled','encrypted')
                BEGIN
                    DELETE FROM download_tasks WHERE id = NEW.id;
                END
            """))

            try:
                result = await conn.execute(text("PRAGMA table_info(subtitle_tasks)"))
                existing_cols = {row[1] for row in result.fetchall()}
                if "cancelled" not in existing_cols:
                    await conn.execute(
                        text("ALTER TABLE subtitle_tasks ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0")
                    )
                    logger.info("Migrated subtitle_tasks: added column 'cancelled'")
            except Exception as migrate_err:
                logger.warning(f"Schema migration skipped/failed: {migrate_err}")

            try:
                result = await conn.execute(text("PRAGMA table_info(burn_subtitle_tasks)"))
                existing_cols = {row[1] for row in result.fetchall()}
                if "cancelled" not in existing_cols:
                    await conn.execute(
                        text("ALTER TABLE burn_subtitle_tasks ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0")
                    )
                    logger.info("Migrated burn_subtitle_tasks: added column 'cancelled'")
            except Exception as migrate_err:
                logger.warning(f"Schema migration skipped/failed: {migrate_err}")

        logger.info("Database initialized successfully with WAL mode and UTF-8 encoding")
    except Exception as e:
        logger.error(f"Failed to initialize database: {e}")
        raise


async def get_session() -> AsyncSession:
    """获取数据库会话"""
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()
