#!/usr/bin/env python3
"""Consulta o preço do WoW Token (região US) e avisa no Telegram.

Só usa a biblioteca padrão. Regras em config.json, editadas pela interface.
"""
import base64
import csv
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

RAIZ = Path(__file__).resolve().parent
CONFIG = RAIZ / "config.json"
HISTORICO = RAIZ / "data" / "history.csv"
ESTADO = RAIZ / "data" / "state.json"

FUSO = ZoneInfo("America/Sao_Paulo")
SEMANA = timedelta(days=7)
HISTORICO_MINIMO = timedelta(days=1)  # antes disso, "menor da semana" não diz nada
GUARDAR = timedelta(days=365)
SEGREDOS = ("BLIZZARD_CLIENT_ID", "BLIZZARD_CLIENT_SECRET", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID")


# --- rede ---------------------------------------------------------------

def pedir_json(url, dados=None, cabecalhos=None, tentativas=3):
    pedido = urllib.request.Request(url, data=dados, headers=cabecalhos or {})
    for n in range(1, tentativas + 1):
        try:
            with urllib.request.urlopen(pedido, timeout=20) as resposta:
                return json.load(resposta)
        except urllib.error.HTTPError as erro:
            # 4xx não melhora repetindo, exceto limite de uso.
            if n == tentativas or (erro.code < 500 and erro.code != 429):
                raise
        except (urllib.error.URLError, TimeoutError):
            if n == tentativas:
                raise
        time.sleep(5 * n)


def buscar_preco(client_id, client_secret):
    """Devolve (momento da atualização, preço em ouro)."""
    basico = base64.b64encode(f"{client_id}:{client_secret}".encode()).decode()
    acesso = pedir_json(
        "https://oauth.battle.net/token",
        dados=b"grant_type=client_credentials",
        cabecalhos={"Authorization": f"Basic {basico}"},
    )["access_token"]
    token = pedir_json(
        "https://us.api.blizzard.com/data/wow/token/index?namespace=dynamic-us&locale=pt_BR",
        cabecalhos={"Authorization": f"Bearer {acesso}"},
    )
    quando = datetime.fromtimestamp(token["last_updated_timestamp"] // 1000, timezone.utc)
    return quando, token["price"] // 10000  # a API responde em cobre


def enviar_telegram(texto):
    dados = urllib.parse.urlencode({
        "chat_id": os.environ["TELEGRAM_CHAT_ID"].strip(),
        "text": texto,
        "disable_web_page_preview": "true",
    }).encode()
    bot = os.environ["TELEGRAM_BOT_TOKEN"].strip()
    pedir_json(f"https://api.telegram.org/bot{bot}/sendMessage", dados=dados)


# --- arquivos -----------------------------------------------------------

def ler_historico():
    if not HISTORICO.exists():
        return []
    with HISTORICO.open(newline="") as arquivo:
        return [(datetime.fromisoformat(l["quando"]), int(l["ouro"])) for l in csv.DictReader(arquivo)]


def gravar_historico(historico):
    with HISTORICO.open("w", newline="") as arquivo:
        escritor = csv.writer(arquivo, lineterminator="\n")
        escritor.writerow(["quando", "ouro"])
        escritor.writerows((q.isoformat(), ouro) for q, ouro in historico)


# --- regras -------------------------------------------------------------

def ouro(valor):
    return f"{valor:,}".replace(",", ".")


def descrever(faixa):
    minimo, maximo = faixa.get("min"), faixa.get("max")
    if minimo is None:
        return f"até {ouro(maximo)}"
    if maximo is None:
        return f"a partir de {ouro(minimo)}"
    return f"de {ouro(minimo)} a {ouro(maximo)}"


def faixa_valida(faixa):
    minimo, maximo = faixa.get("min"), faixa.get("max")
    limites = [v for v in (minimo, maximo) if v is not None]
    if not limites or any(type(v) is not int or v < 0 for v in limites):
        return False
    return len(limites) == 1 or minimo <= maximo


def avaliar(preco, agora, historico, config, estado):
    """Decide o que avisar. `historico` não inclui a leitura atual.

    Devolve (linhas do aviso, novo estado). Quem chama só grava o novo estado
    se o envio funcionar, para que um aviso perdido seja tentado de novo.
    """
    intervalo = timedelta(hours=config.get("intervalo_horas", 6))
    linhas, novo = [], {"faixas": {}}

    def em_repouso(avisado_em):
        return avisado_em is not None and agora - datetime.fromisoformat(avisado_em) < intervalo

    for faixa in config.get("faixas", []):
        if not faixa.get("ativo", True):
            continue
        if not faixa_valida(faixa):
            print(f"::warning::Faixa ignorada, limites inválidos: {faixa.get('nome', '')!r}")
            continue
        minimo, maximo = faixa.get("min"), faixa.get("max")
        # Os limites fazem parte da chave: mudar a faixa a torna nova.
        chave = f"{faixa.get('id')}:{minimo}:{maximo}"
        antes = estado.get("faixas", {}).get(chave, {})
        dentro = (minimo is None or preco >= minimo) and (maximo is None or preco <= maximo)
        avisado_em = antes.get("avisado_em")
        if dentro and not antes.get("dentro"):
            if em_repouso(avisado_em):
                dentro = False  # continua pendente até o intervalo passar
            else:
                linhas.append(f"🎯 Entrou na faixa “{faixa.get('nome') or 'Sem nome'}” ({descrever(faixa)})")
                avisado_em = agora.isoformat()
        novo["faixas"][chave] = {"dentro": dentro, "avisado_em": avisado_em}

    menor = estado.get("menor")
    if menor and agora - datetime.fromisoformat(menor["avisado_em"]) > SEMANA:
        menor = None
    semana = [p for q, p in historico if agora - q <= SEMANA]
    if config.get("menor_preco_semana", True) and semana and agora - historico[0][0] >= HISTORICO_MINIMO:
        minimo = min(semana)
        if menor:
            # Um recorde visto durante o repouso ainda vale quando ele acaba.
            recorde = preco <= minimo and preco < menor["preco"] and not em_repouso(menor["avisado_em"])
        else:
            recorde = preco < minimo
        if recorde:
            dias = min(7, (agora - historico[0][0]).days)
            periodo = "dos últimos 7 dias" if dias == 7 else f"desde o início do histórico ({dias} dia{'s' if dias > 1 else ''})"
            linhas.append(f"📉 Menor preço {periodo}")
            menor = {"preco": preco, "avisado_em": agora.isoformat()}
    if menor:
        novo["menor"] = menor

    resumo = config.get("resumo_diario", {})
    local = agora.astimezone(FUSO)
    hoje = local.date().isoformat()
    if estado.get("resumo"):
        novo["resumo"] = estado["resumo"]
    if resumo.get("ativo") and local.hour >= resumo.get("hora", 9) and estado.get("resumo") != hoje:
        linhas.append("🗓️ Resumo do dia")
        novo["resumo"] = hoje

    return linhas, novo


def montar_mensagem(preco, agora, historico, linhas):
    semana = [p for q, p in historico if agora - q <= SEMANA] + [preco]
    partes = [
        f"WoW Token: {ouro(preco)} de ouro",
        "",
        *linhas,
        "",
        f"Últimos 7 dias: de {ouro(min(semana))} a {ouro(max(semana))}",
    ]
    dono, _, repo = os.environ.get("GITHUB_REPOSITORY", "").partition("/")
    if repo:
        partes.append(f"Ajustar faixas: https://{dono.lower()}.github.io/{repo}/")
    return "\n".join(partes)


# --- execução -----------------------------------------------------------

def main():
    faltando = [nome for nome in SEGREDOS if not os.environ.get(nome, "").strip()]
    if faltando:
        print(f"::warning::Configuração incompleta. Faltam os segredos: {', '.join(faltando)}")
        # Na execução agendada, não falha: evita um e-mail de erro a cada 30 minutos.
        return 0 if os.environ.get("GITHUB_EVENT_NAME") == "schedule" else 1

    config = json.loads(CONFIG.read_text())
    estado = json.loads(ESTADO.read_text()) if ESTADO.exists() else {}
    historico = ler_historico()

    quando, preco = buscar_preco(os.environ["BLIZZARD_CLIENT_ID"].strip(), os.environ["BLIZZARD_CLIENT_SECRET"].strip())
    agora = datetime.now(timezone.utc).replace(microsecond=0)
    print(f"Preço: {ouro(preco)} de ouro (atualizado em {quando.isoformat()})")

    anterior = [linha for linha in historico if linha[0] < quando]
    if not historico or historico[-1][0] < quando:
        gravar_historico([l for l in historico if agora - l[0] <= GUARDAR] + [(quando, preco)])

    linhas, novo = avaliar(preco, agora, anterior, config, estado)
    if os.environ.get("TESTE") == "true":
        linhas.append("✅ Teste: os avisos estão funcionando")
    if linhas:
        enviar_telegram(montar_mensagem(preco, agora, anterior, linhas))
        print("Aviso enviado:", " | ".join(linhas))
    ESTADO.write_text(json.dumps(novo, ensure_ascii=False, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except urllib.error.HTTPError as erro:
        # Sem a URL completa: a do Telegram contém o token do bot.
        servidor = urllib.parse.urlsplit(erro.url or "").hostname
        dica = {
            "oauth.battle.net": "confira BLIZZARD_CLIENT_ID e BLIZZARD_CLIENT_SECRET",
            "api.telegram.org": "confira TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID, e se você já mandou uma mensagem ao bot",
        }.get(servidor, "o serviço pode estar fora do ar")
        print(f"::error::{servidor} respondeu {erro.code}: {dica}")
        sys.exit(1)
