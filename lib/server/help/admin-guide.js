export const adminGuide = [
  {
    id: 'admin-models',
    title: ['DeepSeek 对话服务', 'DeepSeek chat service'],
    summary: ['统一配置对话、联网与文件理解，以及语音能力。', 'Configure chat, web, document understanding, and speech together.'],
    articles: [
      {
        id: 'admin-model-connection',
        title: ['连接 DeepSeek', 'Connect DeepSeek'],
        paragraphs: [
          ['进入“设置 → 管理后台 → DeepSeek 对话服务”，填写 DeepSeek 官方 API Key。密钥加密保存在服务器，对话、搜索、阅读链接、文件解析和语音共用这个密钥。', 'Open Settings → Admin → DeepSeek chat service and enter an official DeepSeek API key. It is encrypted on the server and shared by chat, search, URL reading, document parsing, and speech.'],
          ['平台固定使用 deepseek-flash。可以修改显示名称、思考强度、单次最大输出和默认朗读音色。', 'The platform uses deepseek-flash. You can change its display name, reasoning effort, output limit, and default voice.'],
        ],
        steps: [
          ['填写 DeepSeek API Key，选择思考强度。', 'Enter a DeepSeek API key and choose a reasoning effort.'],
          ['在“对话语音”中选择海星或暗潮音色。', 'Choose the Stella or Tide voice under Chat voice.'],
          ['点击“保存对话设置”，配置对所有用户的新任务生效。', 'Select Save chat settings. The settings apply to new tasks for all users.'],
        ],
        note: ['已有密钥时留空可保留。删除密钥并保存后，对话服务会停用。独立媒体创作继续使用各自的图片和语音服务。', 'Leave the key blank to keep it. Deleting the key disables chat. Media studio continues using its separate image and speech services.'],
        action: { label: ['打开 DeepSeek 对话服务', 'Open DeepSeek chat service'], href: '/settings?section=admin&adminSection=models' },
      },
      {
        id: 'admin-model-costs',
        title: ['查看 DeepSeek 费用', 'DeepSeek costs'],
        paragraphs: [
          ['模型按输入、缓存和输出用量记录费用，包含官方峰谷时段差异。搜索按计费查询次数、网页阅读按抓取次数、语音识别按实际秒数、朗读按实际发送字符记录。', 'Model costs reflect input, cached input, output, and official peak/off-peak rates. Search and fetching use billable counts, transcription uses actual seconds, and speech uses the characters sent.'],
          ['文件原件保存在平台，文档由 DeepSeek 解析。原生文件接口不返回计费页数时，解析费用记录为待核对。文字预览的 OCR 按接口返回的实际页数记录。', 'Original files remain on the platform while DeepSeek parses documents. Native file parsing stays pending review when the API does not report billable pages. OCR text previews use the page count returned by the API.'],
        ],
        action: { label: ['查看用量', 'View usage'], href: '/settings?section=usage' },
      },
    ],
  },
  {
    id: 'admin-skills',
    title: ['全局技能', 'Global skills'],
    summary: ['安装、启用和维护供 Vectaix AI 使用的工作方法与参考资料。', 'Install, enable, and maintain workflows and reference material for Vectaix AI.'],
    articles: [
      {
        id: 'admin-skill-install',
        title: ['从 GitHub 安装技能', 'Install skills from GitHub'],
        paragraphs: [
          ['技能包含处理某类任务的工作方法和参考资料。管理员在“全局技能”中安装后，Vectaix AI 会按任务需要读取已启用的技能。启用的技能供所有用户使用。', 'Skills contain workflows and reference material for particular tasks. After an administrator installs them under Global skills, Vectaix AI reads enabled skills as needed. Enabled skills are available to all users.'],
          ['页面通过 Skills CLI 管理技能。选择来源前，先查看仓库中的技能内容，确认它适合平台要处理的任务。', 'Skills CLI handles installation and maintenance from this page. Before choosing a repository, review its skills and check that they fit the tasks your platform handles.'],
        ],
        steps: [
          ['进入“设置 → 管理后台 → 全局技能”，在“GitHub 来源”填写公开仓库，例如 owner/repository。', 'Open Settings → Admin → Global skills. Enter a public repository, such as owner/repository, under GitHub repository.'],
          ['需要安装其中一个技能时，填写“技能名称”。留空会安装仓库中的全部技能。', 'Enter a Skill name to install a particular skill. Leave it blank to install all skills in the repository.'],
          ['点击“安装技能”，完成后在“全局技能库”核对名称、介绍、来源和启用状态。', 'Click Install skills. When installation completes, check the name, description, source, and enabled state in the skill list.'],
        ],
        action: { label: ['打开全局技能', 'Open global skills'], href: '/settings?section=admin&adminSection=skills' },
      },
      {
        id: 'admin-skill-maintenance',
        title: ['启用、更新和删除技能', 'Enable, update, and delete skills'],
        paragraphs: [
          ['每个技能旁都有启用开关、更新按钮和删除按钮。启用开关控制 Vectaix AI 是否可以读取它。更新按钮通过 Skills CLI 从原仓库更新该技能。', 'Each skill has an enable switch and buttons to update or delete it. The switch controls whether Vectaix AI can read the skill. The update button uses Skills CLI to update it from its original repository.'],
          ['删除时需要再次确认，确认后会从全平台移除该技能及其配套文件。操作后可以展开“查看 Skills CLI 执行记录”查看返回的信息。', 'Confirming deletion removes the skill and its supporting files from the platform. To read a command’s output, expand View Skills CLI output after the operation.'],
        ],
        note: ['同名技能来自不同仓库时，先核对现有技能的来源，再决定要保留哪一个。安装页面会提示来源冲突。', 'If different repositories contain a skill with the same name, check the installed skill’s source before deciding which to keep. The installation page reports source conflicts.'],
        action: { label: ['管理技能库', 'Manage the skill library'], href: '/settings?section=admin&adminSection=skills' },
      },
    ],
  },
  {
    id: 'admin-sandbox',
    title: ['云端沙盒', 'Cloud sandbox'],
    summary: ['配置 Vectaix AI 运行 Python 和技能脚本所需的环境。', 'Configure the environment Vectaix AI uses to run Python and skill scripts.'],
    articles: [
      {
        id: 'admin-sandbox-setup',
        title: ['启用并测试云端执行', 'Enable and test cloud execution'],
        paragraphs: [
          ['Vectaix AI 通过 Railway 云端沙盒执行 Python 和技能脚本，并把结果文件交付到对话。每个任务使用独立环境，任务结束后回收环境。保存的沙盒配置用于所有用户的新任务。', 'Vectaix AI uses Railway cloud sandboxes to run Python and skill scripts and deliver result files in the chat. Each task uses a separate environment that is removed when the task ends. Saved sandbox settings apply to new tasks for all users.'],
          ['“初始化命令”在准备环境时执行，可用于安装额外依赖。Python 和常用的数据、文档处理库已预装。', 'The optional Setup command runs while the environment is being prepared and can install extra dependencies. Python and common data and document libraries are preinstalled.'],
        ],
        steps: [
          ['打开“设置 → 管理后台 → 云端沙盒”，填写 Railway 项目的环境 ID，以及有权访问该环境的 Railway API Token。', 'Open Settings → Admin → Cloud sandbox. Enter the Railway project environment ID and a Railway API token with access to that environment.'],
          ['勾选“启用云端执行”，设置 CPU、内存和单次执行时限，然后点击“保存沙盒设置”。', 'Select Enable cloud execution, set CPU, memory, and the execution time limit, then click Save sandbox settings.'],
          ['保存后点击“测试 Python 执行”，查看连接提示和页面下方的 Python 测试结果。', 'After saving, click Test Python execution and review the connection message and Python test output below.'],
        ],
        note: ['CPU 可设为 0.5 至 4 vCPU，内存可设为 0.5 至 8 GB，单次命令执行时限可设为 10 至 300 秒。测试也会创建沙盒并使用 Railway 的计算资源。', 'CPU can be set from 0.5 to 4 vCPU, memory from 0.5 to 8 GB, and each command’s time limit from 10 to 300 seconds. Running a test also creates a sandbox and uses Railway computing resources.'],
        action: { label: ['打开云端沙盒', 'Open cloud sandbox'], href: '/settings?section=admin&adminSection=sandbox' },
      },
    ],
  },
  {
    id: 'admin-media',
    title: ['图片与语音服务', 'Image and audio services'],
    summary: ['开通创作服务，设置全平台使用的连接和默认参数。', 'Enable creative services and set their connections and defaults for all users.'],
    articles: [
      {
        id: 'admin-media-services',
        title: ['开通图片和语音服务', 'Enable image and audio services'],
        paragraphs: [
          ['在“设置 → 管理后台 → 图片与语音 → 媒体设置”中，分别配置图片服务和语音服务。图片服务用于生成和编辑图片。语音服务有 ElevenLabs 和 MiniMax 两家，可以同时启用，用户在语音合成页面自行切换。', 'Open Settings → Admin → Images and audio → Media settings to configure image and audio services separately. The image service generates and edits images. Speech is available from ElevenLabs and MiniMax. Both can be enabled at once, and users switch between them on the text-to-speech page.'],
          ['MiniMax 固定使用国内版 Speech 2.8 HD，API 地址 https://api.minimax.cn 无需修改，API Key 在 platform.minimaxi.com 创建。声音复刻需要 MiniMax 账户先完成个人或企业实名认证。', 'MiniMax always uses Speech 2.8 HD on the China platform at https://api.minimax.cn. Create the API key at platform.minimaxi.com. Voice cloning requires a MiniMax account with completed personal or business verification.'],
          ['“聊天朗读与 Vectaix AI 配音使用”决定朗读消息和 Vectaix AI 制作配音时用哪一家。所选服务需要启用并填写默认音色。', '“Service for chat read-aloud and Vectaix AI” decides which provider reads messages aloud and creates Vectaix AI’s speech. The selected service must be enabled with a default voice.'],
          ['每项服务都有自己的启用开关、API 地址和 API Key。保存后的服务配置供所有用户使用。', 'Each service has its own Enable switch, API URL, and API key. The saved settings apply to all users.'],
        ],
        steps: [
          ['展开“图片服务”“ElevenLabs 语音服务”或“MiniMax 语音服务”，填写公开的 HTTPS API 地址和对应密钥。', 'Expand Image service, ElevenLabs speech service, or MiniMax speech service and enter its public HTTPS API URL and corresponding key.'],
          ['图片服务选择模型、默认尺寸和张数。语音服务设置音色、格式、采样率、语速等参数。', 'For images, choose the model, default size, and image count. For audio, set the voice, format, sample rate, speed, and other parameters.'],
          ['勾选相应服务的“启用”，点击“保存媒体设置”，再到图片生成或语音合成页面试用。', 'Select Enable for the service and click Save media settings. Then try it in Image generation or Text to speech.'],
        ],
        note: ['已有密钥时，留空会保留它。更换 API 地址时，请重新填写对应的密钥。启用服务需要先保存密钥。', 'Leave the key field blank to keep a saved key. Enter the corresponding key again when changing the API URL. A key must be saved to enable a service.'],
        action: { label: ['打开媒体设置', 'Open media settings'], href: '/settings?section=admin&adminSection=media' },
      },
      {
        id: 'admin-media-defaults',
        title: ['保存全平台默认参数', 'Save defaults for all users'],
        paragraphs: [
          ['管理后台的“图片生成”和“语音合成”工作区提供“设为全平台默认参数”按钮。调整好当前选项后，点击它可以把这些选项保存为平台默认值。', 'In the admin Image generation and Text to speech workspaces, adjust the options and click Set as default for all users to save them as platform defaults.'],
          ['图片可保存当前的模型、尺寸和张数。语音可保存选定音色、格式、采样率、语速等参数，同时把聊天朗读和 Vectaix AI 配音切换到当前这家语音服务。设置默认音色时，请确认该音色适合全平台使用。', 'Image defaults include the current model, size, and image count. Audio defaults include the selected voice, format, sample rate, speed, and other parameters, and switch chat read-aloud and Vectaix AI’s speech to the current provider. When choosing a default voice, check that it is suitable for use across the platform.'],
        ],
        note: ['看到“已保存为全平台媒体默认参数”后，表示当前选项已保存。个人创作和修改全平台默认值是两个独立操作。', 'The message “Saved as the media defaults for all users” confirms that the current options have been saved. Creating personal work and changing platform defaults are separate actions.'],
        action: { label: ['打开后台创作工作区', 'Open the admin creative workspace'], href: '/settings?section=admin&adminSection=image' },
      },
    ],
  },
  {
    id: 'admin-users',
    title: ['用户管理', 'User management'],
    summary: ['查看账号信息，协助普通用户重置密码和清理账号。', 'Review accounts, help users reset passwords, and remove unused accounts.'],
    articles: [
      {
        id: 'admin-user-accounts',
        title: ['查找账号和重置密码', 'Find accounts and reset passwords'],
        paragraphs: [
          ['进入“设置 → 管理后台 → 用户管理”，点击“管理用户”。列表显示邮箱、账号身份、注册时间、对话数量和累计模型花费，可以按邮箱搜索。', 'Open Settings → Admin → User management and click Manage users. The list shows each email, account role, join date, conversation count, and total model spending. You can search by email.'],
          ['普通用户的账号旁提供“重置密码”操作。确认后会生成随机密码，并退出该账号已有的登录会话。', 'Accounts marked User have a Reset password action. Confirming it generates a random password and signs the account out of its existing sessions.'],
        ],
        steps: [
          ['搜索并核对用户邮箱，点击该账号旁的“重置密码”。', 'Search for and verify the user’s email, then click Reset password beside the account.'],
          ['在确认框中核对邮箱，确认重置。页面会显示新密码。', 'Check the email in the confirmation dialog and confirm the reset. The page displays the new password.'],
          ['点击“复制密码”，通过合适的私密渠道交给用户，并请用户登录后修改为自己的密码。', 'Click Copy password and share it privately with the user. Ask them to choose their own password after signing in.'],
        ],
        action: { label: ['打开用户管理', 'Open user management'], href: '/settings?section=admin&adminSection=users' },
      },
      {
        id: 'admin-user-delete',
        title: ['删除普通用户账号', 'Delete a user account'],
        paragraphs: [
          ['在用户列表中找到要删除的普通用户，点击“删除用户”。确认框会显示邮箱和删除范围，请核对后再确认。', 'Find the regular user account in the list and click Delete user. Check the email and the data listed in the confirmation dialog before confirming.'],
          ['删除账号会永久删除该用户的对话、设置和文件。需要保留的资料，应在删除前完成备份或下载。', 'Deleting an account permanently removes that user’s chats, settings, and files. Back up or download anything you need to keep before deleting the account.'],
        ],
        action: { label: ['查看用户列表', 'View the user list'], href: '/settings?section=admin&adminSection=users' },
      },
    ],
  },
];
