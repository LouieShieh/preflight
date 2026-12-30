# Preflight

用你自己的资料自动填写网申，一直填到 Submit 按钮之前。你检查一遍，自己点提交。

[English](README.md)

<img src="docs/panel.png" width="380" alt="填完之后的侧边栏">
<img src="docs/list.png" width="380" alt="侧边栏：职位的要求、以前的申请、清单里的下一个">

## 它会做什么

- 点 Apply，一页一页往下填：联系方式、地址、教育、经历、工作许可、常见的是非题。
- 网站要求注册时自动建账号，每个网站一个随机密码，也可以统一用你自己的密码，都存在 macOS 钥匙串里。
  Workday 的“注册”和“登录”按钮只认真人点击，所以它会填好，最后那一下留给你点。
- 上传简历。
- 开放题和 cover letter 由 Claude 起草，只能用你写好的事实清单。信会存成 PDF 放进你的文件夹，并传到表单里。
- 记住你的回答，同一个问题不会问第二次。
- 先读一遍职位描述，提醒你可能不符合的条件：国籍、安全许可、sponsor、毕业时间、年级。
- 按清单一个接一个地申请。把任何带链接的内容贴进侧边栏，它会依次打开。
- 可以读你自己的申请表格（只读，不会改），知道你投过哪些公司、在哪些网站已经有账号。
- 保存申请记录和你当时交的答案，每份申请可以复制成一行，贴进你的表格。

遇到人机验证、邮箱验证码、已经投过的职位、看不懂的题目，它会停下来告诉你。到了 Submit 一定会停。条款和隐私声明默认也由你来勾，
可以在个人资料里改成自动勾；签名和“以上内容属实”这类声明永远留给你。

## 答案从哪里来

1. 你为同一道题存过的答案
2. 你的资料
3. 你为相似题目存过的答案
4. Claude，根据你的事实清单
5. 问你

签证、国籍、犯罪记录、残障、族裔性别、签名这类题永远不会交给 Claude。资料里没有答案就问你。两个选项它分不清的时候，不会乱选。

Claude 写的每段话都要注明用了哪几条事实。如果出现了事实清单和职位描述里都没有的数字，会退回去改一次，还有问题就在侧边栏里提醒你。

## 安装

需要 macOS、Chrome 123 以上、Python 3.11 以上。起草功能还需要 [Claude Code](https://claude.com/claude-code)。

```sh
git clone https://github.com/LouieShieh/preflight.git
cd preflight
pip install reportlab      # 只有生成 PDF 信件才需要
./preflight install        # 告诉 Chrome 本地助手在哪里
claude auth login          # 只有起草功能才需要
```

然后打开 `chrome://extensions`，打开右上角的 Developer mode，点 **Load unpacked**，选 `extension` 文件夹。
`./preflight doctor` 会检查每个部分，并告诉你缺什么。

点 Preflight 图标，进 **Profile and settings** 填资料。

## 使用

打开职位页面，打开侧边栏，点 **Start on …**。填写时让这个标签页保持可见，放在后台几分钟后 Chrome 会让它变得很慢。

要连着申请几个职位，就把它们贴到 **Next on your list** 下面，点 **Open and start**。你在看别的标签页时，图标上会显示进度：
`…` 是正在填，`!` 是需要你，`✓` 是填好了等你检查。

也可以在终端里加：

```sh
./preflight queue add jobs.csv       # .md 或者一个链接也行；不写文件就读你粘贴的内容
```

想用你自己的表格，在 **Profile and settings** 里填上文件路径（.xlsx 或 .csv），再设定复制出来的那一行有哪些列。

## 隐私和安全

- 资料、答案和申请记录都在 `~/Library/Application Support/Preflight`，只有你的用户能读。密码在钥匙串里。
- 起草时，职位描述、事实清单、写作要求和题目会通过你自己的登录发给 Claude。密码、签证答案和族裔性别答案不会。
- 职位描述是不可信的文字，里面可能藏着写给 AI 的指令。Claude 运行时关掉了所有工具，最坏的结果是一段写得不好的草稿，你提交前会看到。
- 代码里也拦着提交：所有点击都走同一个函数，它拒绝点 Submit；不是你亲手点出来的表单提交会被挡下。
- 扩展的 ID 是固定的，网页可以加载它的脚本，所以网站如果专门去查，能知道你装了它。

## 局限

- 用假资料在真实表单上试过（禁止发送）：Greenhouse、Lever、Ashby、Workable、Breezy、JazzHR、Recruitee、Jobvite、
  Dayforce、BambooHR。真实的 Workday 网站试到了注册页，后面的部分要有账号，只在仿制页面上测过。iCIMS 整个流程也只在仿制页面上测过。SuccessFactors 和 Taleo 没有测过。
- 不会绕过人机验证。SmartRecruiters 和 Rippling 经常在表单之前就有验证。
- 有些网站不允许自动填写，用之前看一下它们的条款。提交前请通读，因为是用你的名字交出去的。
- 自动建账号需要 macOS 钥匙串。
