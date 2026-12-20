"""
Configuration manager for persisted user settings.
"""
import copy
import json
import logging
import os
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

CONFIG_VERSION = "1.0.0"

if getattr(sys, 'frozen', False):
    if sys.platform == 'win32':
        appdata = os.environ.get('APPDATA', os.path.expanduser('~'))
        BASE_DIR = Path(appdata) / 'VidFlow'
    elif sys.platform == 'darwin':
        BASE_DIR = Path.home() / 'Library' / 'Application Support' / 'VidFlow'
    else:
        BASE_DIR = Path.home() / '.local' / 'share' / 'VidFlow'
    BASE_DIR.mkdir(parents=True, exist_ok=True)
else:
    BASE_DIR = Path(__file__).parent.parent.parent

DATA_DIR = BASE_DIR / 'data'
if os.environ.get('VIDFLOW_TEST_DATA_DIR') and 'pytest' in sys.modules:
    DATA_DIR = Path(os.environ['VIDFLOW_TEST_DATA_DIR'])
CONFIG_FILE = DATA_DIR / 'config.json'


def get_default_download_path() -> str:
    try:
        downloads = Path.home() / 'Downloads'
        if downloads.exists():
            vidflow_dir = downloads / 'VidFlow'
            vidflow_dir.mkdir(parents=True, exist_ok=True)
            return str(vidflow_dir)

        fallback = DATA_DIR / 'downloads'
        fallback.mkdir(parents=True, exist_ok=True)
        return str(fallback)
    except Exception as exc:
        logger.error('Failed to get default download path: %s', exc)
        fallback = DATA_DIR / 'downloads'
        fallback.mkdir(parents=True, exist_ok=True)
        return str(fallback)


def get_default_config() -> Dict[str, Any]:
    return {
        '_config_version': CONFIG_VERSION,
        'app': {
            'version': '3.1.0',
            'first_run': True,
            'language': 'zh-CN',
            'theme': 'light',
        },
        'download': {
            'default_path': get_default_download_path(),
            'default_quality': '1080p',
            'default_format': 'mp4',
            'max_concurrent': 3,
            'auto_subtitle': False,
            'auto_translate': False,
            'online_translation_confirmed': False,
        },
        'subtitle': {
            'default_model': 'base',
            'default_source_lang': 'auto',
            'default_target_langs': ['zh'],
            'max_concurrent': 1,
        },
        'advanced': {
            'proxy': {
                'enabled': False,
                'type': 'http',
                'host': '',
                'port': 0,
                'username': '',
                'password': '',
            },
            'notifications': True,
            'auto_update': True,
            'update_server_url': 'https://updates.shcrystal.top',
            'save_history': True,
            'log_level': 'INFO',
            'log_format': '%(asctime)s - %(name)s - %(levelname)s - %(message)s',
        },
    }


def migrate_config(old_config: Dict[str, Any], old_version: str) -> Dict[str, Any]:
    migrated = dict(old_config) if isinstance(old_config, dict) else {}

    try:
        download_cfg = migrated.get('download')
        if isinstance(download_cfg, dict):
            current_path = download_cfg.get('default_path')
            if current_path is None or (isinstance(current_path, str) and not current_path.strip()):
                download_cfg['default_path'] = get_default_download_path()
    except Exception as exc:
        logger.warning('Failed to migrate config from version %s: %s', old_version, exc)

    return migrated


def _validate_preferences(config: Dict[str, Any], *, repair: bool = False):
    """Reject invalid writes and recover individual bad fields in older files."""
    defaults = get_default_config() if repair else {}
    for section in ("download", "app", "advanced"):
        if not isinstance(config.get(section), dict):
            if not repair:
                raise ValueError(f"{section} must be an object")
            config[section] = defaults[section]

    def check(section, field, valid):
        if valid:
            return
        if not repair:
            raise ValueError(f"Invalid setting: {section}.{field}")
        config[section][field] = defaults[section][field]

    download = config["download"]
    for field in ("auto_subtitle", "auto_translate", "online_translation_confirmed"):
        check("download", field, isinstance(download.get(field), bool))
    limit = download.get("max_concurrent")
    check("download", "max_concurrent", type(limit) is int and 1 <= limit <= 10)
    path = download.get("default_path")
    check("download", "default_path", isinstance(path, str) and "\x00" not in path and Path(path).is_absolute())
    check("download", "default_format", download.get("default_format") in ("mp4", "mkv", "webm", "mp3", "m4a"))
    check("download", "default_quality", download.get("default_quality") in (
        "best", "8k", "4k", "2160p", "1440p", "1080p", "720p", "480p", "360p", "audio",
    ))
    check("app", "theme", config["app"].get("theme") in ("light", "dark", "auto"))
    check("app", "language", config["app"].get("language") in ("zh-CN", "en"))
    for field in ("auto_update", "save_history", "notifications"):
        check("advanced", field, isinstance(config["advanced"].get(field), bool))


class ConfigManager:
    def __init__(self, config_file: Optional[Path] = None):
        self.config_file = Path(config_file) if config_file else CONFIG_FILE
        self.config: Dict[str, Any] = {}
        self.load_config()

    def load_config(self) -> Dict[str, Any]:
        try:
            if self.config_file.exists():
                with open(self.config_file, 'r', encoding='utf-8') as handle:
                    loaded_config = json.load(handle)

                config_version = '0.0.0'
                if isinstance(loaded_config, dict):
                    config_version = str(loaded_config.get('_config_version', '0.0.0'))
                else:
                    loaded_config = {}

                if config_version != CONFIG_VERSION:
                    loaded_config = migrate_config(loaded_config, config_version)
                    if isinstance(loaded_config, dict):
                        loaded_config['_config_version'] = CONFIG_VERSION

                self.config = self._merge_config(get_default_config(), loaded_config)
                _validate_preferences(self.config, repair=True)
                logger.info('Configuration loaded from %s', self.config_file)

                if config_version != CONFIG_VERSION:
                    try:
                        self.save_config()
                    except OSError as exc:
                        logger.warning('Using migrated settings without persisting them: %s', exc)
            else:
                self.config = get_default_config()
                self.save_config()
                logger.info('Created default configuration')
        except Exception as exc:
            logger.error('Failed to load config: %s', exc)
            self.config = get_default_config()

        return self.config

    def save_config(self):
        self._persist(self.config)

    def _persist(self, updated: Dict[str, Any]):
        _validate_preferences(updated)
        path = updated["download"]["default_path"]
        if path != self.get("download.default_path"):
            directory = Path(path)
            if os.name == "nt":
                for part in directory.parts[1:]:
                    if part == "..":
                        continue
                    if (part.endswith((" ", ".")) or Path(part).is_reserved()
                            or any(ch in '<>:"|?*' or ord(ch) < 32 for ch in part)):
                        raise ValueError("下载路径包含 Windows 不允许的文件夹名称")
            # 新文件夹可在下载时创建，但已有的上级路径必须是目录。
            while not directory.exists() and directory != directory.parent:
                directory = directory.parent
            if not directory.is_dir():
                raise ValueError("下载路径或其上级目录不可用，请选择有效的文件夹")
        updated['_config_version'] = CONFIG_VERSION
        self.config_file.parent.mkdir(parents=True, exist_ok=True)
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(
                mode='w', encoding='utf-8', dir=self.config_file.parent, delete=False
            ) as handle:
                temporary = Path(handle.name)
                json.dump(updated, handle, indent=2, ensure_ascii=False)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary, self.config_file)
            self.config = updated
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)

    def get(self, key_path: str, default: Any = None) -> Any:
        value: Any = self.config
        for key in key_path.split('.'):
            if isinstance(value, dict) and key in value:
                value = value[key]
            else:
                return default
        return value

    def set(self, key_path: str, value: Any):
        keys = key_path.split('.')
        updated = self.get_all()
        config = updated

        for key in keys[:-1]:
            if key not in config or not isinstance(config[key], dict):
                config[key] = {}
            config = config[key]

        config[keys[-1]] = value
        self._persist(updated)

    def update(self, updates: Dict[str, Any]):
        self._persist(self._merge_config(self.config, updates))

    def reset(self):
        self._persist(get_default_config())
        logger.info('Configuration reset to default')

    def _merge_config(self, base: Dict[str, Any], updates: Dict[str, Any]) -> Dict[str, Any]:
        result = base.copy()
        for key, value in updates.items():
            if key in result and isinstance(result[key], dict) and isinstance(value, dict):
                result[key] = self._merge_config(result[key], value)
            else:
                result[key] = value
        return result

    def get_all(self) -> Dict[str, Any]:
        return copy.deepcopy(self.config)


_config_manager: Optional[ConfigManager] = None


def get_config_manager() -> ConfigManager:
    global _config_manager
    if _config_manager is None:
        _config_manager = ConfigManager()
    return _config_manager


DEFAULT_CONFIG = get_default_config()
