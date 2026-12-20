# Potlyfy

[English](README.md) · **Português (BR)**

[![Release](https://img.shields.io/github/v/release/Potoly/potlyfy?style=flat-square&label=release&color=18181b)](https://github.com/Potoly/potlyfy/releases/latest)
[![Plataforma](https://img.shields.io/badge/plataforma-Android%207.0%2B-18181b?style=flat-square)](#compatibilidade)
[![Licença](https://img.shields.io/github/license/Potoly/potlyfy?style=flat-square&color=18181b)](LICENSE)

Player de música para Android com visual One UI 9 + Liquid Glass, reprodução offline, streaming nativo do YouTube Music via HTTP/2 e downloads integrados do YouTube Music e Spotify.

<p>
  <a href="https://github.com/Potoly/potlyfy/releases/latest">
    <img src="https://img.shields.io/badge/Download-APK%20(Releases)-0f172a?style=for-the-badge&logo=android&logoColor=white" alt="Baixar APK" />
  </a>
</p>

---

## Download (por Arquitetura)

Escolha o APK correspondente à arquitetura do seu celular na página de [Releases](https://github.com/Potoly/potlyfy/releases/latest):

| Arquitetura | Arquivo | Recomendado para |
| :--- | :--- | :--- |
| **`arm64-v8a` (64-bit)** | `Potlyfy-v1.8.0-arm64.apk` | Maioria dos celulares modernos (Galaxy S23/S24/S24 Ultra, linha A recente, etc.) |
| **`armeabi-v7a` (32-bit)** | `Potlyfy-v1.8.0-32bit.apk` | Aparelhos mais antigos com sistema 32-bit (ex.: Galaxy J7) |

Após instalado, o Potlyfy verifica novas versões automaticamente e atualiza por dentro do app em **Configurações → Checar atualizações no GitHub** (detectando a arquitetura correta do aparelho).

---

## Funcionalidades

- **Interface One UI 9 + Liquid Glass**: Views nativas em Kotlin para fundo ambiente fosco (`OneUiAmbientBgView`), distorção de vidro (`OneUiGlassDistortionView`), barra de onda líquida (`OneUiWaveBarView`) e trava de gesto (`OneUiSwipeLockView`).
- **Streaming nativo do YouTube Music**: Cliente HTTP/2 InnerTube (`YtmInnerTubeClient.kt`) e worker de streaming (`YtmStreamWorker.kt`).
- **Biblioteca offline e downloads integrados**: Serviço de download em segundo plano (`PotlyfyDownloadService.kt`) com suporte ao YouTube Music e resolução de faixas do Spotify (`SpotifyResolver.kt`).
- **Organização da biblioteca**: Telas de álbum e artista, seletor de capas com deduplicação, detecção de duplicatas, rolagem rápida em pílula e armazenamento local persistente.
- **Atualizador interno via GitHub**: Seleciona automaticamente o APK correto (`arm64` ou `32bit`) em `Potoly/potlyfy`.

## Screenshots

> Capturas reais do aplicativo podem ser adicionadas em `docs/screenshots/` a partir de um aparelho Android conectado.

## Instalação

1. Baixe o APK correspondente à arquitetura do seu dispositivo em [Releases](https://github.com/Potoly/potlyfy/releases/latest).
2. Abra o arquivo `.apk` baixado no celular.
3. Permita a instalação de fontes desconhecidas quando solicitado e confirme.

## Compilação a partir do Código-Fonte

### Requisitos

- **Node.js** 20+ e **npm**
- **JDK** 17
- **Android SDK** (`minSdkVersion 24`, `targetSdkVersion 35`, `compileSdkVersion 37` configurados em `app.json`)
- **Android NDK** (para compilação nativa do React Native / Hermes)

### Passo a passo

```bash
# 1. Instalar dependências
npm install

# 2. Executar em desenvolvimento (Expo dev client)
npx expo run:android

# 3. Gerar APKs de release (arm64-v8a, armeabi-v7a, universal)
cd android
./gradlew assembleRelease
```

No Windows PowerShell:

```powershell
cd android
.\gradlew.bat assembleRelease
```

O split por ABI (`arm64-v8a`, `armeabi-v7a` e `universal`) está habilitado em `android/app/build.gradle`. Os APKs gerados ficam em `android/app/build/outputs/apk/release/`.

## Tecnologias

- **Framework**: React Native `0.88.1`, Expo `~58.0`, TypeScript `~6.0`
- **Nativo Android**: Kotlin, Views customizadas, Foreground Service (`FOREGROUND_SERVICE_MEDIA_PLAYBACK`)
- **Áudio e UI**: `expo-audio`, `expo-blur`, `expo-linear-gradient`, `react-native-svg`, `lucide-react-native`
- **Armazenamento**: `@react-native-async-storage/async-storage`, `expo-file-system`

## Compatibilidade

- **Sistema**: Android 7.0+ (`minSdkVersion 24`, `targetSdkVersion 35`)
- **Arquiteturas**: `arm64-v8a` (64-bit), `armeabi-v7a` (32-bit)
- **Permissões**: Internet, Wake Lock, Foreground Service (reprodução de mídia), Leitura de áudio / armazenamento

## Licença

Distribuído sob a [Licença MIT](LICENSE) © 2026 Potoly. Construído com [Expo](https://expo.dev) e [React Native](https://reactnative.dev) (MIT).
