# Publicação no npm e distribuição no GitHub

A **0.1.1** é a primeira versão destinada ao npm. O mantenedor publica essa versão manualmente, com autenticação interativa e 2FA. A tag `v0.1.1` só permite simulação no workflow, inclusive em disparos manuais. A partir da próxima versão estável, a publicação pode usar o Trusted Publishing.

Para cada release, guarde o mesmo `.tgz`, `manifest.json` e `SHA256SUMS`. Registre o SHA aprovado e o hash de `SHA256SUMS` em um canal de revisão separado. Recalcular todos os hashes sobre um pacote substituído não demonstra sua origem. Nunca repita `npm pack` para completar uma publicação iniciada.

## Antes de começar

1. Crie a conta em [npmjs.com](https://www.npmjs.com/signup), verifique o e-mail e [habilite 2FA](https://docs.npmjs.com/configuring-two-factor-authentication/) para login e operações de escrita. Cadastre uma alternativa de acesso, guarde os códigos de recuperação fora do computador e confira o [procedimento de recuperação](https://docs.npmjs.com/recovering-your-2fa-enabled-account/).
2. Use uma estação confiável com PowerShell 7, Git, Node.js 24, npm estável ≥ 11.5.1, `tar` e GitHub CLI recente com suporte a `gh api --paginate --slurp`. Confira `gh auth status` e o acesso de escrita à release. O consumidor do pacote pode usar Node.js a partir de 22.18.0.
3. Verifique os direitos de distribuição, a licença MIT, o nome público, o histórico do PR e a aprovação independente. Promova a revisão aprovada para `main`. Confira os quatro resultados do CI no SHA que receberá a tag. Autorize e crie a tag protegida `v0.1.1` pelo processo de manutenção. Os comandos abaixo apenas obtêm a tag existente.
4. Não execute em máquina compartilhada, com token de automação, proxy que reescreva o pacote ou arquivos `.npmrc` de projeto. O login interativo grava a sessão no `.npmrc` do usuário. Proteja-o, nunca o versione e evite registrar seu conteúdo, códigos de uso único e logs de autenticação. Use `npm logout` ao encerrar uma sessão temporária.

## Preparar a 0.1.1 sem publicar

Execute os blocos na mesma sessão de PowerShell 7. Use o SHA de 40 caracteres da revisão aprovada, obtido na revisão de release por um canal confiável. Para tags anotadas, compare o commit apontado pela tag.

```powershell
$ErrorActionPreference = 'Stop'
function Invoke-ReleaseTool([string]$Tool) {
    & $Tool @args
    if ($LASTEXITCODE -ne 0) { throw "Falha em $Tool (saída $LASTEXITCODE)" }
}

$repo = 'jezreel8858/notebooklm-browser-mcp-cli'
$registry = 'https://registry.npmjs.org/'
$tag = 'v0.1.1'
$sha = Read-Host 'SHA do commit aprovado em main'
if ($sha -cnotmatch '^[a-f0-9]{40}$') { throw 'SHA inválido' }
$dir = Join-Path ([IO.Path]::GetTempPath()) ('nlm-release-' + [guid]::NewGuid())
Invoke-ReleaseTool git clone --no-checkout "https://github.com/$repo.git" $dir
Set-Location -LiteralPath $dir
Invoke-ReleaseTool git switch --detach "refs/tags/$tag"
function Test-ReleaseSource {
    if ((Invoke-ReleaseTool git rev-parse HEAD) -cne $sha) { throw 'HEAD divergente' }
    if ((Invoke-ReleaseTool git rev-parse "refs/tags/$tag^{commit}") -cne $sha) { throw 'Tag divergente' }
    Invoke-ReleaseTool git merge-base --is-ancestor $sha origin/main
    if (Invoke-ReleaseTool git status --porcelain) { throw 'Checkout alterado' }
    if (Test-Path -LiteralPath .npmrc) { throw 'Configuração local inesperada' }
}
Test-ReleaseSource
$nodeVersion = Invoke-ReleaseTool node --version
$npmVersion = Invoke-ReleaseTool npm --version
"Node $nodeVersion, npm $npmVersion"
if ($nodeVersion -notmatch '^v24\.' -or [version]$npmVersion -lt [version]'11.5.1') { throw 'Revise as versões' }
if ((Invoke-ReleaseTool npm config get registry) -cne $registry) { throw 'Registry divergente' }
Invoke-ReleaseTool npm ci --include=optional --ignore-scripts
Invoke-ReleaseTool npm run typecheck
Invoke-ReleaseTool npm run release:prepare
$env:EXPECTED_DIGEST = (Get-FileHash -Algorithm SHA256 -LiteralPath release/SHA256SUMS).Hash.ToLowerInvariant()
Invoke-ReleaseTool npm run release:verify
$tgz = './release/notebooklm-browser-mcp-cli-0.1.1.tgz'
$manifest = Get-Content -Raw -Encoding utf8 -LiteralPath release/manifest.json | ConvertFrom-Json
if ($manifest.version -cne '0.1.1' -or $manifest.revision -cne $sha) { throw 'Candidato divergente' }
Get-Content -LiteralPath release/SHA256SUMS
"SHA-256 de SHA256SUMS para aprovação: $env:EXPECTED_DIGEST"
$manifest.inventory
if ((Invoke-ReleaseTool node scripts/registry.mjs check) -cne 'publish') { throw 'Versão existente. Use a recuperação.' }
Invoke-ReleaseTool npm run release:dry-run
```

`release:prepare` exige árvore limpa e diretório `release/` vazio. O `prepack` limpa `dist/` e compila uma vez. O processo lê os membros do tarball, compara os bytes ao build, confere a licença e gera manifesto, SHA-256 e SRI SHA-512. Testa o consumidor ESM e TypeScript estrito, a CLI e o MCP, prefixo global temporário, instalação sem opcionais e `npm exec` offline. Não usa uma conta Google. `release:verify` funciona sem recompilar, inclusive em Linux, onde `(cd release && sha256sum -c SHA256SUMS)` também confere os dois arquivos. `release:dry-run` verifica primeiro o artefato e passa o caminho local a [npm publish --dry-run](https://docs.npmjs.com/cli/v11/commands/npm-publish/).

O helper `check` consulta metadados públicos diretamente. Para o primeiro envio aceita somente HTTP 404 com a resposta de pacote ausente esperada. Isso não reserva o nome. Se já houver registro, confira no npm se a conta tem permissão sobre o pacote, por exemplo com `npm owner ls notebooklm-browser-mcp-cli`. Pare para resolver titularidade, histórico e eventuais conflitos. Nunca deduza disponibilidade de timeout ou erro de autenticação.

## Publicar manualmente após aprovação

**A partir daqui há escrita externa.** Confira a simulação e guarde uma cópia privada dos três arquivos fora da pasta temporária. Compare o digest com o que foi aprovado. Confirme o usuário esperado e complete a autenticação interativa solicitada pelo npm. Execute o bloco uma vez.

```powershell
Invoke-ReleaseTool npm login "--registry=$registry"
$usuario = Invoke-ReleaseTool npm whoami "--registry=$registry"
if ((Read-Host "Confirme o usuário autorizado digitando $usuario") -cne $usuario) { throw 'Identidade não confirmada' }
Invoke-ReleaseTool git fetch origin main "refs/tags/${tag}:refs/tags/$tag"
Test-ReleaseSource
if ((Read-Host 'SHA-256 aprovado de SHA256SUMS') -cne $env:EXPECTED_DIGEST) { throw 'Digest não aprovado' }
Invoke-ReleaseTool npm run release:verify
if ((Invoke-ReleaseTool node scripts/registry.mjs check) -cne 'publish') { throw 'Não publicar' }
if ((Read-Host 'Digite PUBLICAR 0.1.1 para enviar este tarball') -cne 'PUBLICAR 0.1.1') { throw 'Cancelado' }
try {
    Invoke-ReleaseTool npm publish $tgz --ignore-scripts --access public --tag latest "--registry=$registry" --fetch-retries=0
} catch {
    Write-Warning 'Resultado incerto. Confira o registro. Não repita o envio.'
    Invoke-ReleaseTool node scripts/registry.mjs verify
}
```

### Verificar e completar a GitHub Release

Se houver atraso de propagação, repita apenas leituras até confirmar o resultado. Com `verify` bem-sucedido, o último comando abaixo cria ou completa a release da tag e anexa os **mesmos** arquivos. Não requer proveniência OIDC para o bootstrap feito na estação do mantenedor.

```powershell
Test-ReleaseSource
Invoke-ReleaseTool npm run release:verify
Invoke-ReleaseTool node scripts/registry.mjs verify
Invoke-ReleaseTool npm view notebooklm-browser-mcp-cli@0.1.1 version dist.integrity "--registry=$registry"
Invoke-ReleaseTool npm dist-tag ls notebooklm-browser-mcp-cli "--registry=$registry"
Invoke-ReleaseTool node scripts/github-release.mjs $sha
```

Confira a página da release e os três assets. O helper verifica a tag remota e o SRI no npm antes de escrever. Ele compara hashes de arquivos existentes, envia só os ausentes e finaliza apenas o rascunho que identifica com o digest do pacote. Rascunho desconhecido, asset divergente ou upload incompleto exigem intervenção. Arquive os comprovantes sem dados de autenticação.

## Configurar Trusted Publishing perto da próxima release

Uma [configuração nova do npm](https://docs.npmjs.com/trusted-publishers/) exige a primeira publicação bem-sucedida **em até dois dias**. Ela será vinculada à identidade imutável do repositório. Faça isso quando a próxima versão já puder ser publicada. Simulações não validam o vínculo. Se expirar, exclua a configuração expirada no npm, recrie-a e conclua uma publicação autorizada dentro do prazo.

1. Proteja `main` e as tags `v*` com regras do repositório. Restrinja criação, movimentação e exclusão de tags aos responsáveis. Exija revisão de mudanças nos workflows, scripts de release e lockfile. Uma tag pode carregar sua própria versão do workflow. Confira a procedência antes de autorizá-la.
2. Em **Settings → Environments**, crie [`npm-production`](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments). Permita somente tags de versão (`v*` como regra de **tag**, sem branches). Exija revisão do mantenedor e bloqueie autoaprovação quando houver outro revisor e o plano permitir. Evite bypass e não adicione segredos npm.
3. Nas configurações do pacote no npmjs.com, cadastre o Trusted Publisher com estes valores exatos.

| Campo | Valor |
| --- | --- |
| Provider | GitHub Actions |
| Organization or user | `jezreel8858` |
| Repository | `notebooklm-browser-mcp-cli` |
| Workflow filename | `publish-npm.yml` |
| Environment | `npm-production` |
| Ações | Permitir publicação direta com `npm publish`. Não habilitar gestão independente de dist-tags. |

O fluxo usa runner hospedado pelo GitHub, Ubuntu e Node.js 24. O mínimo atual do npm para OIDC é Node.js 22.14.0 com npm 11.5.1. O projeto exige Node.js ≥ 22.18.0. Somente `publish` recebe `id-token: write` e somente `release` recebe `contents: write`. Não configure `NPM_TOKEN`, PAT ou `NODE_AUTH_TOKEN`. A CLI obtém a credencial durante a publicação. `npm whoami` pertence ao procedimento manual. Depois de confirmar o fluxo, revise as políticas de 2FA e desabilite tokens de publicação dispensáveis.

## Releases seguintes

1. Parta de `develop` atualizado, faça a mudança em branch própria e atualize a versão estável no manifesto e nas duas entradas do lockfile. Não altere `apiVersion` para acompanhar a versão do pacote. Revise exemplos fixados. Abra PR, obtenha revisão independente, integre em `develop` e promova para `main`.
2. Confira o CI de `main` no SHA pretendido. Para simular antes de criar uma tag, use **Actions → npm distribution → Run workflow** em `main` com `dry-run`. O workflow deve estar na branch padrão. A simulação não usa o Environment, não grava no npm e não cria releases.
3. Crie a tag protegida `vX.Y.Z` no commit aprovado. O push de uma tag nova aciona o workflow. Tags leves e anotadas são resolvidas até o commit. Versão, repositório, referência, SHA do evento e histórico de `origin/main` devem coincidir. Pré-releases são recusadas. A matriz reutilizada de [test.yml](../.github/workflows/test.yml) roda para a revisão do evento. Falha ou salto de gate obrigatório bloqueia a publicação.
4. Examine o pacote, o digest e a execução antes de aprovar `npm-production`. O artefato pertence à mesma execução e é baixado pelo ID com nova conferência de digest. A concorrência por referência e a fila exclusiva de `latest` evitam publicações simultâneas. Para iniciar manualmente uma publicação autorizada, selecione **a própria tag** e `publish`, por exemplo `gh workflow run publish-npm.yml --ref vX.Y.Z -f operation=publish`. Não faça isso se outra publicação estiver em curso.
5. Verifique a versão pública, o SRI e `latest`. Para pacote e repositório públicos, o npm gera proveniência automaticamente por Trusted Publishing. Confira no npm a identidade do publisher e o vínculo da proveniência com workflow, tag e SHA. Verifique os logs do job OIDC e o histórico de publicação da conta sem expor credenciais. No checkout da revisão com os arquivos aprovados, rode `node scripts/registry.mjs verify-oidc`. Ele cruza o assunto, digest, repositório, workflow, referência e revisão da declaração SLSA. Para validação criptográfica independente, instale a versão exata em projeto limpo com lockfile e scripts desativados e rode [`npm audit signatures`](https://docs.npmjs.com/cli/v11/commands/npm-audit/). Confira os assets da GitHub Release.

## Falhas e recuperação

| Situação | Conduta |
| --- | --- |
| Nome indisponível ou titularidade incerta | Suspenda o envio. Confira proprietário e permissões no npm. Mudança de nome exige nova revisão dos contratos e exemplos. |
| Versão já publicada | Compare `dist.integrity` com `manifest.json`. Se idêntico, continue apenas a verificação e a release. Se divergente, preserve evidências, interrompa e investigue. O par nome/versão não pode ser reutilizado, mesmo após remoção. |
| Login ou 2FA recusados | Confira conta, e-mail verificado, sessão, dispositivo e método de recuperação. Renove o login interativo e verifique o registro antes de decidir sobre nova tentativa. Nunca grave OTP na linha de comando. |
| OIDC recusado ou vínculo expirado | Verifique runner hospedado, versões, `id-token: write`, Environment e cadastro. Confira `repository.url` igual a `git+https://github.com/jezreel8858/notebooklm-browser-mcp-cli.git`, capitalização e nome físico `publish-npm.yml`. Recrie vínculos expirados. Não use token como fallback. |
| Falha de hash, tag, manifesto ou proveniência | Pare. Compare SHA aprovado, digest registrado, conteúdo e origem da execução. Não substitua arquivos ou aprove novos hashes para contornar discrepâncias. |
| HTTP 401, 403, 429, 5xx ou rede indisponível | Corrija acesso ou aguarde a recuperação do serviço. Repita somente a consulta. A ausência do pacote inteiro bloqueia o fluxo automatizado. |
| Timeout após envio | Trate o estado como desconhecido. Com os mesmos arquivos, execute `node scripts/registry.mjs check` e `verify` ou `verify-oidc`. Aguarde propagação. Só autorize outra tentativa depois de confirmar ausência e excluir envio em curso. Nunca repita às cegas. |
| npm confirmado e GitHub incompleto | Preserve os arquivos originais. Prefira **Re-run failed jobs** da mesma execução, mantendo o ID do artefato. Se necessário, recupere os três arquivos aprovados em `release/` no SHA original, confira `EXPECTED_DIGEST` e `npm run release:verify` e execute apenas `node scripts/github-release.mjs <sha>`. Não reconstrua. Se outra versão já detiver `latest`, confira separadamente o SRI histórico e finalize manualmente só os assets ausentes, sem recuar a etiqueta. |
| Versão com defeito | Suspenda a promoção, comunique o impacto e oriente a fixar a última versão boa. Com autorização, use `npm deprecate notebooklm-browser-mcp-cli@X.Y.Z "Use a versão corrigida A.B.C"`. Entregue uma correção com nova versão e tag. Não use `unpublish` como reversão de rotina. |
| `latest` incorreta | Suspenda publicações. Registre as etiquetas atuais, identifique e valide o SRI da versão boa, avalie consumidores e obtenha aprovação explícita. Somente em recuperação manual autorizada use `npm dist-tag add notebooklm-browser-mcp-cli@X.Y.Z latest` e confira com `npm dist-tag ls notebooklm-browser-mcp-cli`. Não altere tags Git. |

Consulte o [workflow de publicação](../.github/workflows/publish-npm.yml), as [regras de concorrência](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) e a [documentação do GitHub Actions](https://docs.github.com/en/actions).
