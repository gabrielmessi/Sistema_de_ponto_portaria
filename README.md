# Sistema de Ponto - Portaria

Aplicação independente do painel administrativo, conectada ao mesmo projeto Supabase.

## Funcionamento
- O responsável entra com uma conta autorizada em public.portaria_users.
- O terminal identifica um rosto por vez e compara com os três modelos faciais cadastrados.
- Cada colaborador pode registrar quatro etapas em sequência: entrada, saída para almoço, retorno do almoço e saída do trabalho.
- O terminal respeita o intervalo mínimo de cinco minutos entre marcações, conforme a regra ativa no JavaScript e no PostgreSQL.
- Toda marcação automática exige localização GPS com precisão de até 150 metros; se a localização estiver ausente ou fora desse limite, a marcação automática não é aceita.
- Se a identificação não for conclusiva, o responsável pode confirmar presencialmente a identidade.
- A atividade é sincronizada com o painel administrativo em tempo real quando há conexão.

## Modo offline
- O terminal deve ser aberto e preparado pelo menos uma vez com internet e sessão autorizada.
- O aplicativo e os modelos faciais são armazenados em cache pelo Service Worker.
- Dados de colaboradores, modelos faciais e marcações recentes ficam em IndexedDB para permitir a operação durante uma queda de conexão.
- O cache local é criptografado com AES-GCM e uma chave não exportável gerada pelo navegador.
- Marcações offline entram em uma fila local com identificador único e horário capturado no dispositivo.
- Ao recuperar a conexão, a Portaria envia a fila para a função gate_sync_offline_punches; registros já recebidos não são duplicados.
- O indicador do terminal informa o estado da conexão e a quantidade de registros pendentes.
- A fila permanece no dispositivo se a sincronização falhar.

**Limitação importante:** enquanto estiver sem internet, o horário é obtido do relógio do dispositivo. Um navegador não consegue provar criptograficamente que esse relógio não foi alterado. Por isso, registros offline ficam identificados como offline no banco e precisam ser tratados com essa limitação em mente. Para uso como registro oficial de jornada, a política de contingência e a confiabilidade do relógio do terminal precisam ser validadas.

## Segurança
- Não existe cadastro público.
- A Portaria não pode cadastrar colaboradores, alterar horários ou acessar relatórios administrativos.
- Modelos faciais são entregues somente à sessão autenticada e ativa da Portaria por uma RPC restrita.
- Fotos de referência ficam em bucket privado e não são expostas ao terminal.
- O reconhecimento não possui prova de vida; o responsável deve supervisionar e conferir exceções.
- O cache offline contém dados pessoais e biométricos no dispositivo. Use um terminal dedicado, com bloqueio de tela, conta de sistema restrita e acesso físico controlado. Limpar os dados do navegador apaga o cache local e a fila ainda não sincronizada.

## Supabase
Projeto: hdecwcuzqlhdrkevwfia.
A função gate_sync_offline_punches está implantada no projeto Supabase hdecwcuzqlhdrkevwfia pela migration 20261210210339_offline_portaria_sync.sql, versionada no repositório administrativo.

## Publicação
Publique a raiz deste repositório em um host estático HTTPS. A câmera exige contexto seguro (HTTPS) e permissão do navegador. Nunca inclua chaves secretas ou service_role no front-end.


## PAD experimental (modo de observação)
- A Portaria carrega o motor independente Liveness (MediaPipe + MiniFASNet-V2/V1SE) quando há conexão.
- A análise é executada localmente no navegador e exibida como diagnóstico experimental; não substitui a identificação facial existente, não aprova nem bloqueia marcações e não envia frames para o Supabase.
- O PAD depende de rede para carregar os módulos/modelos e não é garantido no modo offline. Se falhar, o fluxo atual da Portaria permanece inalterado.
- A classificação do ensemble ainda não é prova de vivacidade nem está aprovada para decisões de acesso ou jornada.


## Validação PAD na marcação automática
- O reconhecimento facial automático só registra ponto após 8 amostras temporais, com predominância de classe 1 e direção positiva de evidência nos dois modelos MiniFASNet.
- Uma janela com predominância não viva e direção negativa concordante dos dois modelos rejeita a marcação automática e abre a conferência presencial.
- Divergência, ausência do PAD ou falha técnica não aprovam a marcação automática: encaminham para conferência presencial.
- A conferência manual permanece disponível para o responsável confirmar a identidade. O PAD é uma proteção experimental em piloto e não deve ser tratado como garantia antifraude certificada.
