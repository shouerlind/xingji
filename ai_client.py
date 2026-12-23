"""随玩向导的 OpenAI 兼容接口。"""
from __future__ import annotations

import http.client
import json
from urllib.parse import urlsplit

import preferences


DEEPSEEK = {'base_url': 'https://api.deepseek.com', 'protocol': 'chat', 'model': 'deepseek-flash'}
ENDPOINTS = {'chat': '/chat/completions', 'responses': '/responses'}
LOCAL_HOSTS = ('localhost', '127.0.0.1', '::1')


def normalize(settings, *, require_model=True):
    address = str(settings.get('base_url') or '').strip().rstrip('/')
    protocol = settings.get('protocol', 'chat')
    model = str(settings.get('model') or '').strip()
    if not address or not address.isascii() or not address.isprintable() or any(c in address for c in ' \\?#@'):
        raise ValueError('请填写 API 地址，密钥请单独填写。')
    try:
        parts = urlsplit(address if '://' in address else '//' + address)
        host, port = parts.hostname, parts.port
        if not host or port == 0 or parts.netloc.endswith(':'):
            raise ValueError
    except ValueError:
        raise ValueError('请检查 API 地址和端口号。') from None
    local = host in LOCAL_HOSTS
    scheme = parts.scheme or ('http' if local else 'https')
    if scheme != 'https' and not (local and scheme == 'http'):
        raise ValueError('远程 API 请使用 HTTPS，本机服务可以使用 HTTP。')
    path = parts.path
    for kind, suffix in ENDPOINTS.items():
        if path.endswith(suffix):
            protocol = kind
            path = path.removesuffix(suffix).rstrip('/') or suffix
            break
    else:
        if not path and host != 'api.deepseek.com':
            path = '/v1'
    if protocol not in ENDPOINTS:
        raise ValueError('请选择 Chat Completions 或 Responses 协议。')
    if require_model and (not model or not model.isprintable() or len(model) > 256):
        raise ValueError('请选择或输入模型 ID。')
    return {'base_url': f'{scheme}://{parts.netloc.lower()}{path}', 'protocol': protocol, 'model': model}


def connection(key=None, settings=None, *, require_model=True):
    saved = preferences.read_ai() if key is None or settings is None else {}
    previous = saved.get('service', DEEPSEEK)
    service = normalize(settings if settings is not None else previous, require_model=require_model)
    if key is None:
        # 切换服务只能使用新填的密钥。无密钥的本机网关也不携带上个服务的凭据。
        key = preferences.get_key(saved) if service['base_url'] == previous['base_url'] else ''
    key = key.strip()
    if '://' in key or key.lower().startswith(('localhost:', '127.0.0.1:')):
        raise ValueError('这里填入的是链接，请将它粘贴到「API 地址」。')
    if key and (not key.isascii() or not key.isprintable() or ' ' in key or len(key) > 2048):
        raise ValueError('请检查 API Key，去掉空格和换行。')
    if not key and urlsplit(service['base_url']).hostname not in LOCAL_HOSTS:
        raise ValueError('请填写此服务的 API Key。')
    return service, key


def request(service, key, path, payload=None, *, has_image=False):
    url = urlsplit(service['base_url'])
    transport = http.client.HTTPSConnection if url.scheme == 'https' else http.client.HTTPConnection
    headers = {'Accept': 'application/json'}
    if key:
        headers['Authorization'] = 'Bearer ' + key
    body = None
    if payload is not None:
        headers['Content-Type'] = 'application/json'
        body = json.dumps(payload, ensure_ascii=False).encode()
    conn = transport(url.hostname, url.port, timeout=110 if has_image else (90 if body else 12))
    try:
        root = url.path.removesuffix(ENDPOINTS[service['protocol']])
        conn.request('POST' if body else 'GET', root + path, body, headers)
        response = conn.getresponse()
        if response.status != 200:
            reasons = {
                400: '当前模型可能不支持图片理解，可换用视觉模型或取消附图后重试。' if has_image else '请核对模型 ID 和接口协议。',
                401: '请检查此地址对应的 API Key。',
                402: '请检查账户余额。',
                403: '请检查密钥和模型访问权限。',
                404: '请核对 API 地址、协议和模型 ID。',
                405: '请检查 API 地址和协议。',
                422: '当前模型可能不支持图片输入或当前协议，可切换模型或取消附图后重试。' if has_image else '请检查模型是否支持当前协议。',
                429: '请检查请求频率或可用额度。',
            }
            reason = reasons.get(response.status, '请检查服务状态后重试。')
            raise ValueError(f'接口返回 HTTP {response.status}。{reason}')
        data = json.loads(response.read(4 * 1024 * 1024))
        if not isinstance(data, dict):
            raise ValueError('接口回复格式有误，请核对 API 地址和协议。')
        return data
    except json.JSONDecodeError:
        raise ValueError('接口未返回 JSON，请确认使用的是 API 地址。') from None
    except TimeoutError:
        raise ValueError('等待接口回复超时，请稍后重试或换一个模型。') from None
    except (OSError, http.client.HTTPException):
        if url.hostname in LOCAL_HOSTS:
            raise ValueError('连不上本机服务，请检查网关是否启动、端口是否正确。') from None
        raise ValueError('连不上 AI 服务，请检查 API 地址和网络。') from None
    finally:
        conn.close()


def models(key, settings):
    service, key = connection(key, settings, require_model=False)
    data = request(service, key, '/models').get('data')
    if isinstance(data, list):
        ids = [item.get('id') for item in data if isinstance(item, dict)]
        choices = [name for name in ids if isinstance(name, str) and name.strip()]
        if choices:
            return list(dict.fromkeys(choices))
    raise ValueError('未获取到模型列表，请手动填写模型 ID。')


def complete(service, key, prompt, system='', image_url=''):
    protocol = service['protocol']
    payload = {'model': service['model']}
    if protocol == 'responses':
        if image_url:
            content = [
                {'type': 'input_text', 'text': prompt},
                {'type': 'input_image', 'image_url': image_url},
            ]
            payload.update(input=[{'role': 'user', 'content': content}], store=False)
        else:
            payload.update(input=prompt, store=False)
        if system:
            payload['instructions'] = system
    else:
        if image_url:
            user_content = [
                {'type': 'text', 'text': prompt},
                {'type': 'image_url', 'image_url': {'url': image_url}},
            ]
        else:
            user_content = prompt
        messages = [{'role': 'user', 'content': user_content}]
        if system:
            messages.insert(0, {'role': 'system', 'content': system})
        payload['messages'] = messages
        if service == DEEPSEEK and not image_url:
            payload.update(thinking={'type': 'disabled'}, max_tokens=550 if system else 8, temperature=0.2)
    data = request(service, key, ENDPOINTS[protocol], payload, has_image=bool(image_url))
    try:
        if protocol == 'responses':
            text = data.get('output_text') or '\n'.join(
                part['text'] for item in data['output'] if item.get('type') == 'message'
                for part in item['content'] if part.get('type') == 'output_text')
        else:
            text = data['choices'][0]['message']['content']
        if isinstance(text, str) and text.strip():
            return text.strip()
    except (KeyError, IndexError, TypeError, AttributeError):
        raise ValueError('回复格式不匹配，请核对接口协议。') from None
    raise ValueError('模型返回了空回复，请重试或切换模型。')
