# Gladiador Hub Life

Site: https://hmisalesdesigner.github.io/Gladiador-Hub-Life/

Site pessoal para acompanhar a saúde, com gráficos de evolução:

- **Perfil**: idade, tipo sanguíneo, altura, biotipo, condições e medicamentos
- **Medidas**: peso, IMC, % de gordura e medidas musculares
- **Força**: cargas por exercício e 1RM estimado
- **Em casa**: treinos com rotinas prontas e minutos por semana
- **Sono**: horas, qualidade e médias da semana
- **Exames**: qualquer exame, com painel de sangue (último valor, referência e tendência)
- **Saúde bucal**: infográfico de cuidados e lembrete da próxima consulta e troca de escova

## Onde ficam os dados

**Nenhum dado fica neste repositório.** O site é só a aplicação. Depois do login com Google, ele lê e grava
o arquivo `dados-saude.json` na pasta **"Gladiador Hub Life"** (antes "Projeto Street Fighter - Saúde"; a pasta antiga é renomeada sozinha no login) do seu Google Drive, com cópias
diárias na subpasta `backups`. O acesso usa o escopo `drive.file`: o site só enxerga os arquivos que ele mesmo criou,
nunca o resto do seu Drive. O token de acesso fica só na memória da aba e some ao fechar.

O Client ID em `config.js` é público por natureza: sem o seu login e consentimento ele não acessa nada.

## Configurar o login Google (uma vez)

1. Acesse <https://console.cloud.google.com/> e crie um projeto (ex.: `saude-forca`).
2. **APIs e serviços → Biblioteca**: ative a **Google Drive API**.
3. **APIs e serviços → Tela de permissão OAuth** (Google Auth Platform): tipo **Externo**, preencha nome do app e seu e-mail.
   Em **Público-alvo / Usuários de teste**, adicione o seu próprio e-mail Google. Deixe o app em modo **Teste**:
   assim só os e-mails listados conseguem entrar.
4. **Clientes → Criar cliente**: tipo **Aplicativo da Web**.
   Em **Origens JavaScript autorizadas**, adicione `https://hmisalesdesigner.github.io` (só a origem, sem `/Gladiador-Hub-Life/`).
5. Copie o **ID do cliente** (termina em `.apps.googleusercontent.com`) e cole em `config.js`, no campo `CLIENT_ID`.

## Estrutura dos dados (`dados-saude.json`)

```json
{
  "versao": 1,
  "perfil":  { "nome": "", "nascimento": "AAAA-MM-DD", "sexo": "", "tipoSanguineo": "O+", "altura": 180, "biotipo": "", "condicoes": "", "medicamentos": "" },
  "medidas": [{ "id": "", "data": "AAAA-MM-DD", "peso": 80, "gordura": 15, "bracoD": 38, "cintura": 82 }],
  "cargas":  [{ "id": "", "data": "AAAA-MM-DD", "exercicio": "Supino", "carga": 80, "reps": 8, "series": 3 }],
  "exames":  [{ "id": "", "data": "AAAA-MM-DD", "tipo": "Lipidograma", "laboratorio": "", "obs": "",
               "resultados": [{ "nome": "LDL", "valor": 120, "unidade": "mg/dL", "refMin": null, "refMax": 130 }] }],
  "sono":        [{ "id": "", "data": "AAAA-MM-DD", "dormir": "23:30", "acordar": "06:45", "horas": 7.25, "qualidade": 4, "despertares": 1 }],
  "treinosCasa": [{ "id": "", "data": "AAAA-MM-DD", "rotina": "HIIT 20 min", "duracao": 20, "rpe": 8, "exercicios": "..." }],
  "bucal":       [{ "id": "", "data": "AAAA-MM-DD", "procedimento": "Consulta/limpeza", "profissional": "", "obs": "" }]
}
```

Exames aceitam qualquer tipo e quantidade de itens; valores fora da referência aparecem em vermelho.
