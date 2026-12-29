"""
四协议统一 HTTP / SSE 适配层：
- openai_chat      : /v1/chat/completions
- openai_responses : /v1/responses
- anthropic        : /v1/messages
- gemini           : /v1beta/models/{model}:generateContent / :streamGenerateContent

支持 3 种代理模式：
- system : 跟随 Windows 系统代理（httpx trust_env=True + 自动读 Windows 注册表系统代理）
- direct : 强制直连（绕过所有代理）
- custom : 自定义代理（如 http://127.0.0.1:7897）
"""

import json
import sys
import time
from typing import Any, Dict, List, Optional, Tuple
import urllib.request

import httpx


def _get_windows_system_proxy() -> Optional[str]:
    if sys.platform != "win32":
        return None
    proxies = urllib.request.getproxies()
    raw = proxies.get("https") or proxies.get("http")
    if not raw:
        return None
    if "://" not in raw:
        return "http://" + raw
    return raw


def make_httpx_client(
    proxy_mode: str = "system",
    custom_proxy: str = "",
    timeout_sec: float = 90.0,
) -> httpx.Client:
    timeout = httpx.Timeout(connect=20.0, read=timeout_sec, write=30.0, pool=15.0)
    if proxy_mode == "direct":
        return httpx.Client(trust_env=False, timeout=timeout, follow_redirects=True)
    if proxy_mode == "custom" and custom_proxy.strip():
        p = custom_proxy.strip()
        if "://" not in p:
            p = "http://" + p
        return httpx.Client(
            proxy=p, trust_env=False, timeout=timeout, follow_redirects=True
        )
    # system mode: combine env & Windows registry proxy
    win_proxy = _get_windows_system_proxy()
    if win_proxy:
        return httpx.Client(
            proxy=win_proxy, trust_env=False, timeout=timeout, follow_redirects=True
        )
    return httpx.Client(trust_env=True, timeout=timeout, follow_redirects=True)


def normalize_base_url(base_url: str) -> str:
    return base_url.strip().rstrip("/")


def join_v1(base_url: str, sub_path: str) -> str:
    b = normalize_base_url(base_url)
    sp = sub_path if sub_path.startswith("/") else "/" + sub_path
    if b.endswith("/v1") and sp.startswith("/v1/"):
        return b + sp[3:]
    return b + sp


def join_gemini(base_url: str, sub_path: str) -> str:
    b = normalize_base_url(base_url)
    sp = sub_path if sub_path.startswith("/") else "/" + sub_path
    if b.endswith("/v1beta") and sp.startswith("/v1beta/"):
        return b + sp[7:]
    if b.endswith("/v1") and sp.startswith("/v1beta/"):
        return b[:-3] + sp
    return b + sp


def fetch_models(
    protocol: str,
    base_url: str,
    api_key: str,
    proxy_mode: str = "system",
    custom_proxy: str = "",
    timeout_sec: float = 25.0,
    extra_headers: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    with make_httpx_client(proxy_mode, custom_proxy, timeout_sec) as client:
        try:
            if protocol == "gemini":
                qs = f"?key={api_key}" if api_key else ""
                url = join_gemini(base_url, f"/v1beta/models{qs}")
                headers = {"User-Agent": "RelayBench/1.2"}
                if extra_headers:
                    headers.update(extra_headers)
                resp = client.get(url, headers=headers)
                if resp.status_code != 200:
                    return {
                        "ok": False,
                        "models": [],
                        "error": f"HTTP {resp.status_code}: {resp.text[:240]}",
                    }
                data = resp.json()
                models = []
                for m in data.get("models") or []:
                    mid = str(m.get("name") or "").replace("models/", "")
                    if mid:
                        models.append(mid)
                return {"ok": True, "models": sorted(set(models)), "error": ""}

            url = join_v1(base_url, "/v1/models")
            headers = {"User-Agent": "RelayBench/1.2"}
            if protocol == "anthropic":
                headers["anthropic-version"] = "2023-06-01"
                if api_key:
                    headers["x-api-key"] = api_key
                    headers["Authorization"] = f"Bearer {api_key}"
            elif api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            if extra_headers:
                headers.update(extra_headers)

            resp = client.get(url, headers=headers)
            if resp.status_code != 200:
                return {
                    "ok": False,
                    "models": [],
                    "error": f"HTTP {resp.status_code}: {resp.text[:240]}",
                }
            data = resp.json()
            items = data.get("data") or data.get("models") or []
            models = [str(m.get("id") or m.get("name")) for m in items if isinstance(m, dict) and (m.get("id") or m.get("name"))]
            return {"ok": True, "models": sorted(set(models)), "error": ""}
        except Exception as e:
            return {"ok": False, "models": [], "error": str(e)}


# ---------------------------------------------------------------------------
# 统一单次请求（非流式）与流式测速请求
# ---------------------------------------------------------------------------

def build_request(
    protocol: str,
    base_url: str,
    api_key: str,
    model: str,
    messages: List[Dict[str, Any]],
    system: str = "",
    max_tokens: int = 256,
    cache_system: bool = False,
    prompt_cache_key: str = "",
    tools: Optional[List[Dict[str, Any]]] = None,
    force_tool_name: str = "",
    json_schema: Optional[Dict[str, Any]] = None,
    stream: bool = False,
    extra_headers: Optional[Dict[str, str]] = None,
) -> Tuple[str, Dict[str, str], Dict[str, Any]]:
    if protocol == "anthropic":
        url = join_v1(base_url, "/v1/messages")
        headers = {
            "Content-Type": "application/json",
            "anthropic-version": "2023-06-01",
            "User-Agent": "claude-cli/2.0 RelayBench/1.2",
        }
        if api_key:
            headers["x-api-key"] = api_key
        if extra_headers:
            headers.update(extra_headers)
        payload: Dict[str, Any] = {
            "model": model,
            "max_tokens": max_tokens,
            "messages": messages,
        }
        if system:
            if cache_system:
                payload["system"] = [
                    {
                        "type": "text",
                        "text": system,
                        "cache_control": {"type": "ephemeral"},
                    }
                ]
            else:
                payload["system"] = system
        if tools:
            payload["tools"] = tools
            if force_tool_name:
                payload["tool_choice"] = {"type": "tool", "name": force_tool_name}
        if stream:
            payload["stream"] = True
        return url, headers, payload

    if protocol == "openai_responses":
        url = join_v1(base_url, "/v1/responses")
        headers = {
            "Content-Type": "application/json",
            "User-Agent": "codex-cli/1.0 RelayBench/1.2",
        }
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        if extra_headers:
            headers.update(extra_headers)
        payload = {
            "model": model,
            "max_output_tokens": max(max_tokens, 32),
            "input": messages,
        }
        if system:
            payload["instructions"] = system
        if prompt_cache_key:
            payload["prompt_cache_key"] = prompt_cache_key
        if tools:
            payload["tools"] = tools
            if force_tool_name:
                payload["tool_choice"] = {"type": "function", "name": force_tool_name}
        if json_schema:
            payload["text"] = {
                "format": {
                    "type": "json_schema",
                    "name": json_schema["name"],
                    "strict": True,
                    "schema": json_schema["schema"],
                }
            }
        if stream:
            payload["stream"] = True
        return url, headers, payload

    if protocol == "gemini":
        if stream:
            action = f"streamGenerateContent?alt=sse&key={api_key}" if api_key else "streamGenerateContent?alt=sse"
        else:
            action = f"generateContent?key={api_key}" if api_key else "generateContent"
        url = join_gemini(base_url, f"/v1beta/models/{model}:{action}")
        headers = {
            "Content-Type": "application/json",
            "User-Agent": "RelayBench/1.2",
        }
        if extra_headers:
            headers.update(extra_headers)
        contents = []
        for m in messages:
            role = "model" if m.get("role") == "assistant" else "user"
            txt = m.get("content") if isinstance(m.get("content"), str) else json.dumps(m.get("content"), ensure_ascii=False)
            contents.append({"role": role, "parts": [{"text": txt}]})
        payload = {
            "contents": contents,
            "generationConfig": {"maxOutputTokens": max_tokens},
        }
        if system:
            payload["systemInstruction"] = {"parts": [{"text": system}]}
        if tools:
            payload["tools"] = [{"functionDeclarations": tools}]
            if force_tool_name:
                payload["toolConfig"] = {
                    "functionCallingConfig": {
                        "mode": "ANY",
                        "allowedFunctionNames": [force_tool_name],
                    }
                }
        if json_schema:
            payload["generationConfig"]["responseMimeType"] = "application/json"
            payload["generationConfig"]["responseSchema"] = json_schema["schema"]
        return url, headers, payload

    # Default: openai_chat
    url = join_v1(base_url, "/v1/chat/completions")
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "RelayBench/1.2",
    }
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    if extra_headers:
        headers.update(extra_headers)
    full_msgs = []
    if system:
        full_msgs.append({"role": "system", "content": system})
    full_msgs.extend(messages)
    payload = {
        "model": model,
        "max_tokens": max_tokens,
        "messages": full_msgs,
    }
    if prompt_cache_key:
        payload["prompt_cache_key"] = prompt_cache_key
    if tools:
        payload["tools"] = tools
        if force_tool_name:
            payload["tool_choice"] = {
                "type": "function",
                "function": {"name": force_tool_name},
            }
    if json_schema:
        payload["response_format"] = {
            "type": "json_schema",
            "json_schema": {
                "name": json_schema["name"],
                "strict": True,
                "schema": json_schema["schema"],
            },
        }
    if stream:
        payload["stream"] = True
        payload["stream_options"] = {"include_usage": True}
    return url, headers, payload


def parse_usage_and_meta(protocol: str, body: Dict[str, Any]) -> Dict[str, Any]:
    """统一提取 response_id, model, text, reasoning_text, tool_calls, usage(input/output/cache_read/cache_write/reasoning_tokens)"""
    resp_id = str(body.get("id") or "")
    rmodel = str(body.get("model") or body.get("modelVersion") or "")
    text = ""
    reasoning_text = ""
    tool_calls: List[Dict[str, Any]] = []
    in_tok = 0
    out_tok = 0
    cache_read = 0
    cache_write = 0
    reasoning_tok = 0
    has_thinking_sig = False
    raw_usage = body.get("usage") or body.get("usageMetadata") or {}

    if protocol == "anthropic":
        for blk in body.get("content") or []:
            btype = blk.get("type")
            if btype == "text":
                text += blk.get("text") or ""
            elif btype == "thinking":
                reasoning_text += blk.get("thinking") or ""
                if blk.get("signature"):
                    has_thinking_sig = True
            elif btype == "tool_use":
                tool_calls.append(
                    {
                        "id": blk.get("id") or "",
                        "name": blk.get("name") or "",
                        "arguments": blk.get("input") or {},
                    }
                )
        cache_read = int(raw_usage.get("cache_read_input_tokens") or 0)
        cache_write = int(raw_usage.get("cache_creation_input_tokens") or 0)
        in_tok = int(raw_usage.get("input_tokens") or 0) + cache_read + cache_write
        out_tok = int(raw_usage.get("output_tokens") or 0)

    elif protocol == "openai_responses":
        for item in body.get("output") or []:
            itype = item.get("type")
            if itype == "reasoning":
                has_thinking_sig = True
                for s in item.get("summary") or []:
                    reasoning_text += s.get("text") or ""
            elif itype == "message":
                for c in item.get("content") or []:
                    if c.get("type") in ("output_text", "text"):
                        text += c.get("text") or ""
            elif itype == "function_call":
                raw_args = item.get("arguments") or "{}"
                try:
                    parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                except Exception:
                    parsed_args = raw_args
                tool_calls.append(
                    {
                        "id": item.get("call_id") or item.get("id") or "",
                        "name": item.get("name") or "",
                        "arguments": parsed_args,
                    }
                )
        in_tok = int(raw_usage.get("input_tokens") or 0)
        out_tok = int(raw_usage.get("output_tokens") or 0)
        idets = raw_usage.get("input_tokens_details") or {}
        odets = raw_usage.get("output_tokens_details") or {}
        cache_read = int(idets.get("cached_tokens") or 0)
        cache_write = int(idets.get("cache_write_tokens") or 0)
        reasoning_tok = int(odets.get("reasoning_tokens") or 0)

    elif protocol == "gemini":
        cands = body.get("candidates") or []
        if cands:
            parts = ((cands[0].get("content") or {}).get("parts")) or []
            for p in parts:
                if p.get("thought"):
                    reasoning_text += p.get("text") or ""
                    has_thinking_sig = True
                elif "text" in p:
                    text += p.get("text") or ""
                elif "functionCall" in p:
                    fc = p["functionCall"]
                    tool_calls.append(
                        {
                            "id": fc.get("id") or "call_0",
                            "name": fc.get("name") or "",
                            "arguments": fc.get("args") or {},
                        }
                    )
        in_tok = int(raw_usage.get("promptTokenCount") or 0)
        out_tok = int(raw_usage.get("candidatesTokenCount") or 0)
        cache_read = int(raw_usage.get("cachedContentTokenCount") or 0)
        reasoning_tok = int(raw_usage.get("thoughtsTokenCount") or 0)

    else:
        # openai_chat
        choices = body.get("choices") or []
        if choices:
            msg = choices[0].get("message") or {}
            text = msg.get("content") or ""
            reasoning_text = msg.get("reasoning_content") or msg.get("reasoning") or ""
            if reasoning_text:
                has_thinking_sig = True
            for tc in msg.get("tool_calls") or []:
                fn = tc.get("function") or {}
                raw_args = fn.get("arguments") or "{}"
                try:
                    parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                except Exception:
                    parsed_args = raw_args
                tool_calls.append(
                    {
                        "id": tc.get("id") or "",
                        "name": fn.get("name") or "",
                        "arguments": parsed_args,
                    }
                )
        in_tok = int(raw_usage.get("prompt_tokens") or raw_usage.get("input_tokens") or 0)
        out_tok = int(raw_usage.get("completion_tokens") or raw_usage.get("output_tokens") or 0)
        pdets = raw_usage.get("prompt_tokens_details") or {}
        cdets = raw_usage.get("completion_tokens_details") or {}
        idets = raw_usage.get("input_tokens_details") or {}
        odets = raw_usage.get("output_tokens_details") or {}
        cache_read = int(
            pdets.get("cached_tokens")
            or idets.get("cached_tokens")
            or raw_usage.get("cache_read_input_tokens")
            or 0
        )
        cache_write = int(raw_usage.get("claude_cache_creation_5_m_tokens") or 0)
        reasoning_tok = int(
            cdets.get("reasoning_tokens") or odets.get("reasoning_tokens") or 0
        )

    return {
        "response_id": resp_id,
        "model": rmodel,
        "text": text,
        "reasoning_text": reasoning_text,
        "has_thinking_sig": has_thinking_sig or (reasoning_tok > 0),
        "tool_calls": tool_calls,
        "input_tokens": in_tok,
        "output_tokens": out_tok,
        "cache_read_tokens": cache_read,
        "cache_write_tokens": cache_write,
        "reasoning_tokens": reasoning_tok,
        "raw_usage": raw_usage,
    }


def call_json(
    client: httpx.Client,
    protocol: str,
    base_url: str,
    api_key: str,
    model: str,
    messages: List[Dict[str, Any]],
    **kwargs: Any,
) -> Dict[str, Any]:
    url, headers, payload = build_request(
        protocol, base_url, api_key, model, messages, stream=False, **kwargs
    )
    t0 = time.perf_counter()
    try:
        resp = client.post(url, headers=headers, json=payload)
        elapsed = time.perf_counter() - t0
        if resp.status_code != 200:
            return {
                "ok": False,
                "status": resp.status_code,
                "elapsed": elapsed,
                "error": f"HTTP {resp.status_code}: {resp.text[:260]}",
            }
        body = resp.json()
        parsed = parse_usage_and_meta(protocol, body)
        parsed.update({"ok": True, "status": 200, "elapsed": elapsed, "error": ""})
        return parsed
    except Exception as e:
        return {
            "ok": False,
            "status": 0,
            "elapsed": time.perf_counter() - t0,
            "error": str(e),
        }


def call_stream(
    client: httpx.Client,
    protocol: str,
    base_url: str,
    api_key: str,
    model: str,
    messages: List[Dict[str, Any]],
    **kwargs: Any,
) -> Dict[str, Any]:
    url, headers, payload = build_request(
        protocol, base_url, api_key, model, messages, stream=True, **kwargs
    )
    t0 = time.perf_counter()
    ttfb: Optional[float] = None
    chunks = 0
    text_parts: List[str] = []
    reasoning_parts: List[str] = []
    out_tok = 0
    in_tok = 0
    resp_id = ""
    rmodel = ""
    try:
        with client.stream("POST", url, headers=headers, json=payload) as resp:
            if resp.status_code != 200:
                body_err = resp.read().decode("utf-8", errors="replace")[:260]
                return {
                    "ok": False,
                    "status": resp.status_code,
                    "elapsed": time.perf_counter() - t0,
                    "error": f"HTTP {resp.status_code}: {body_err}",
                }
            for raw_line in resp.iter_lines():
                line = raw_line.strip()
                if not line.startswith("data:"):
                    continue
                ds = line[5:].strip()
                if not ds or ds == "[DONE]":
                    continue
                try:
                    obj = json.loads(ds)
                except Exception:
                    continue

                if protocol == "anthropic":
                    et = obj.get("type")
                    if et == "message_start":
                        msg = obj.get("message") or {}
                        resp_id = str(msg.get("id") or resp_id)
                        rmodel = str(msg.get("model") or rmodel)
                        u = msg.get("usage") or {}
                        in_tok = int(u.get("input_tokens") or in_tok)
                    elif et == "content_block_delta":
                        d = obj.get("delta") or {}
                        piece = d.get("text") or ""
                        rpiece = d.get("thinking") or ""
                        if piece or rpiece:
                            if ttfb is None:
                                ttfb = time.perf_counter() - t0
                            chunks += 1
                            if piece:
                                text_parts.append(piece)
                            if rpiece:
                                reasoning_parts.append(rpiece)
                    elif et == "message_delta":
                        u = obj.get("usage") or {}
                        if u.get("output_tokens"):
                            out_tok = int(u["output_tokens"])

                elif protocol == "openai_responses":
                    et = obj.get("type")
                    if et == "response.created":
                        r = obj.get("response") or {}
                        resp_id = str(r.get("id") or resp_id)
                        rmodel = str(r.get("model") or rmodel)
                    elif et == "response.output_text.delta":
                        piece = obj.get("delta") or ""
                        if piece:
                            if ttfb is None:
                                ttfb = time.perf_counter() - t0
                            chunks += 1
                            text_parts.append(piece)
                    elif et == "response.reasoning_summary_text.delta":
                        rpiece = obj.get("delta") or ""
                        if rpiece:
                            if ttfb is None:
                                ttfb = time.perf_counter() - t0
                            reasoning_parts.append(rpiece)
                    elif et == "response.completed":
                        r = obj.get("response") or {}
                        u = r.get("usage") or {}
                        in_tok = int(u.get("input_tokens") or in_tok)
                        out_tok = int(u.get("output_tokens") or out_tok)

                elif protocol == "gemini":
                    if obj.get("modelVersion") and not rmodel:
                        rmodel = str(obj["modelVersion"])
                    cands = obj.get("candidates") or []
                    if cands:
                        for p in ((cands[0].get("content") or {}).get("parts")) or []:
                            txt = p.get("text") or ""
                            if txt:
                                if ttfb is None:
                                    ttfb = time.perf_counter() - t0
                                chunks += 1
                                if p.get("thought"):
                                    reasoning_parts.append(txt)
                                else:
                                    text_parts.append(txt)
                    um = obj.get("usageMetadata") or {}
                    if um.get("promptTokenCount"):
                        in_tok = int(um["promptTokenCount"])
                    if um.get("candidatesTokenCount"):
                        out_tok = int(um["candidatesTokenCount"])

                else:
                    # openai_chat
                    if obj.get("id") and not resp_id:
                        resp_id = str(obj["id"])
                    if obj.get("model") and not rmodel:
                        rmodel = str(obj["model"])
                    if obj.get("usage"):
                        u = obj["usage"]
                        in_tok = int(u.get("prompt_tokens") or in_tok)
                        out_tok = int(u.get("completion_tokens") or out_tok)
                    ch = obj.get("choices") or []
                    if ch:
                        d = ch[0].get("delta") or {}
                        piece = d.get("content") or ""
                        rpiece = d.get("reasoning_content") or d.get("reasoning") or ""
                        if piece or rpiece:
                            if ttfb is None:
                                ttfb = time.perf_counter() - t0
                            chunks += 1
                            if piece:
                                text_parts.append(piece)
                            if rpiece:
                                reasoning_parts.append(rpiece)

        total = time.perf_counter() - t0
        full_text = "".join(text_parts)
        if not out_tok:
            out_tok = max(chunks, len(full_text) // 2)
        gen_time = max(total - (ttfb or total), 0.05)
        tps = out_tok / gen_time if out_tok else 0.0
        return {
            "ok": True,
            "status": 200,
            "ttfb": round(ttfb or total, 3),
            "total": round(total, 3),
            "tps": round(tps, 2),
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "response_id": resp_id,
            "model": rmodel or model,
            "text": full_text,
            "reasoning_text": "".join(reasoning_parts),
            "error": "",
        }
    except Exception as e:
        return {
            "ok": False,
            "status": 0,
            "elapsed": time.perf_counter() - t0,
            "error": str(e),
        }
