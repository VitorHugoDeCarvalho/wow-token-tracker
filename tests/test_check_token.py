import io
import json
import sys
import tempfile
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import check_token as ct

AGORA = datetime(2026, 12, 28, 15, 0, tzinfo=timezone.utc)  # 12h em Brasília
H = timedelta(hours=1)


def hist(*precos, inicio=AGORA - 8 * 24 * H, passo=24 * H):
    return [(inicio + passo * i, p) for i, p in enumerate(precos)]


def cfg(*faixas, **extra):
    return {"faixas": list(faixas), "menor_preco_semana": False, "intervalo_horas": 6, **extra}


def faixa(minimo=None, maximo=None, **extra):
    return {"id": "a", "nome": "Teste", "min": minimo, "max": maximo, "ativo": True, **extra}


class Faixas(unittest.TestCase):
    def test_limites(self):
        casos = [
            (faixa(None, 200), 200, True), (faixa(None, 200), 201, False),
            (faixa(300, None), 300, True), (faixa(300, None), 299, False),
            (faixa(200, 300), 250, True), (faixa(200, 300), 199, False),
            (faixa(200, 300, ativo=False), 250, False),
            (faixa(None, None), 250, False), (faixa(300, 200), 250, False), (faixa("1", None), 250, False),
        ]
        for f, preco, avisa in casos:
            with self.subTest(f=f, preco=preco):
                self.assertEqual(bool(ct.avaliar(preco, AGORA, [], cfg(f), {})[0]), avisa)

    def test_avisa_so_ao_entrar_e_respeita_intervalo(self):
        c, estado, avisos = cfg(faixa(None, 200)), {}, []
        # entra, fica, sai, volta cedo demais (pendente), continua até passar as 6h
        for horas, preco in [(0, 190), (1, 180), (2, 210), (3, 190), (5, 190), (6, 190), (7, 190)]:
            linhas, estado = ct.avaliar(preco, AGORA + horas * H, [], c, estado)
            if linhas:
                avisos.append(horas)
        self.assertEqual(avisos, [0, 6])

    def test_mudar_limites_avisa_de_novo(self):
        _, estado = ct.avaliar(190, AGORA, [], cfg(faixa(None, 200)), {})
        self.assertTrue(ct.avaliar(190, AGORA + H, [], cfg(faixa(None, 195)), estado)[0])


class MenorDaSemana(unittest.TestCase):
    c = cfg(menor_preco_semana=True)

    def test_so_conta_sete_dias(self):
        h = hist(100, 300, 280, 290)  # o 100 tem 8 dias
        self.assertTrue(ct.avaliar(270, AGORA, h, self.c, {})[0])
        self.assertFalse(ct.avaliar(280, AGORA, h, self.c, {})[0])

    def test_precisa_de_um_dia_de_historico(self):
        self.assertFalse(ct.avaliar(100, AGORA, hist(200, inicio=AGORA - 2 * H), self.c, {})[0])
        self.assertFalse(ct.avaliar(100, AGORA, [], self.c, {})[0])

    def test_queda_continua_nao_gera_spam(self):
        h, estado, avisos = hist(300, 300, 300), {}, []
        for i in range(24):  # cai a cada meia hora, por 12 horas
            agora, preco = AGORA + i * H / 2, 299 - i
            linhas, estado = ct.avaliar(preco, agora, h, self.c, estado)
            h.append((agora, preco))
            if linhas:
                avisos.append(i / 2)
        self.assertEqual(avisos, [0, 6])

    def test_recorde_durante_repouso_e_avisado_depois(self):
        h = hist(300, 300, 300)
        _, estado = ct.avaliar(290, AGORA, h, self.c, {})
        h.append((AGORA, 290))
        linhas, estado = ct.avaliar(280, AGORA + H, h, self.c, estado)
        self.assertFalse(linhas)
        h.append((AGORA + H, 280))
        self.assertTrue(ct.avaliar(280, AGORA + 6 * H, h, self.c, estado)[0])


class Resumo(unittest.TestCase):
    def test_uma_vez_por_dia_depois_da_hora(self):
        c = cfg(resumo_diario={"ativo": True, "hora": 12})
        self.assertFalse(ct.avaliar(1, AGORA - H, [], c, {})[0])
        linhas, estado = ct.avaliar(1, AGORA, [], c, {})
        self.assertTrue(linhas)
        self.assertFalse(ct.avaliar(1, AGORA + H, [], c, estado)[0])
        self.assertTrue(ct.avaliar(1, AGORA + 24 * H, [], c, estado)[0])


class Execucao(unittest.TestCase):
    def setUp(self):
        pasta = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.estado, self.historico = pasta / "state.json", pasta / "history.csv"
        config = pasta / "config.json"
        config.write_text(json.dumps(cfg(faixa(None, 250000))))
        self.enterContext(mock.patch.multiple(ct, CONFIG=config, ESTADO=self.estado, HISTORICO=self.historico))
        self.enterContext(mock.patch.dict("os.environ", {n: "x" for n in ct.SEGREDOS} | {"GITHUB_REPOSITORY": "Fulano/repo"}))
        self.enterContext(mock.patch("builtins.print"))
        self.pedidos = []

    def servidor(self, telegram_ok=True):
        def abrir(pedido, timeout):
            self.pedidos.append(pedido)
            if "oauth" in pedido.full_url:
                corpo = {"access_token": "abc"}
            elif "blizzard" in pedido.full_url:
                corpo = {"last_updated_timestamp": 1798470000000, "price": 2401230000}
            elif telegram_ok:
                corpo = {"ok": True}
            else:
                raise urllib.error.HTTPError(pedido.full_url, 403, "Forbidden", {}, None)
            return io.BytesIO(json.dumps(corpo).encode())
        return mock.patch("urllib.request.urlopen", abrir)

    def test_fluxo_completo(self):
        with self.servidor():
            self.assertEqual(ct.main(), 0)
            self.assertEqual(ct.main(), 0)
        enviados = [p for p in self.pedidos if "telegram" in p.full_url]
        self.assertEqual(len(enviados), 1)
        self.assertIn(b"240.123", enviados[0].data)
        self.assertEqual(self.pedidos[1].get_header("Authorization"), "Bearer abc")
        self.assertEqual([p for _, p in ct.ler_historico()], [240123])

    def test_falha_no_telegram_guarda_preco_e_tenta_de_novo(self):
        with self.servidor(telegram_ok=False), self.assertRaises(urllib.error.HTTPError):
            ct.main()
        self.assertEqual(len(ct.ler_historico()), 1)
        self.assertFalse(self.estado.exists())
        with self.servidor():
            ct.main()
        self.assertTrue(any("telegram" in p.full_url for p in self.pedidos[-1:]))

    def test_sem_segredos(self):
        for evento, codigo in [("schedule", 0), ("workflow_dispatch", 1)]:
            with mock.patch.dict("os.environ", {"TELEGRAM_CHAT_ID": "", "GITHUB_EVENT_NAME": evento}):
                self.assertEqual(ct.main(), codigo)


if __name__ == "__main__":
    unittest.main()
