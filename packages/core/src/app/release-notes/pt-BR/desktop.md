---
version: 0.24.0
---

Adicionar um dispositivo agora verifica sua senha mestra antes de enviar qualquer dado do seu cofre, e o Bramble não causa mais travamentos no Windows.

- No Windows, o Bramble não faz mais a tela inteira travar enquanto está em execução, e o Acesso rápido abre no tamanho certo.
- Adicionar um dispositivo agora verifica se os dois dispositivos conhecem sua senha mestra antes de enviar qualquer dado do seu cofre.
- Um novo dispositivo só sincroniza depois que seus outros dispositivos confirmam que ele foi adicionado com sua senha mestra. Configurações → Sincronização mostra quais dispositivos estão confirmados, e você pode remover um que esteja aguardando.
- Um dispositivo que é desbloqueado sem sua senha mestra a pede uma vez, em Configurações → Sincronização, para poder verificar novos dispositivos.
- O código de recuperação agora se chama código de emergência.
- Quando seu próprio servidor de caixa de correio não aceita o token de acesso, o Bramble agora informa isso.
