<?php
/**
 * Plugin Name:       Primewise Chatbot
 * Description:       Adds the Primewise Founders Club assistant widget to the site. The chat logic runs on a separate API service; this plugin only loads the widget and stores its settings.
 * Version:           0.1.0
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * License:           Proprietary
 * Text Domain:       primewise-chatbot
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'PF_CHATBOT_VERSION', '0.1.0' );
define( 'PF_CHATBOT_OPTION', 'pf_chatbot_settings' );

/** Defaults. */
function pf_chatbot_defaults() {
	return array(
		'enabled'       => 0,
		'api_url'       => '',
		'primary_color' => '#5b3df5',
		'position'      => 'right',
		'auto_open_ms'  => 0,
		'exclude_paths' => '',
		'hide_on_shop'  => 1,
	);
}

function pf_chatbot_settings() {
	$s = wp_parse_args( get_option( PF_CHATBOT_OPTION, array() ), pf_chatbot_defaults() );
	// wp-config.php can pin the API URL per environment: define( 'PF_CHATBOT_API_URL', 'https://...' );
	if ( defined( 'PF_CHATBOT_API_URL' ) && PF_CHATBOT_API_URL ) {
		$s['api_url'] = PF_CHATBOT_API_URL;
	}
	return $s;
}

/** Sanitise settings on save. */
function pf_chatbot_sanitize( $in ) {
	$d   = pf_chatbot_defaults();
	$out = array();
	$out['enabled'] = empty( $in['enabled'] ) ? 0 : 1;
	$url            = isset( $in['api_url'] ) ? esc_url_raw( trim( $in['api_url'] ), array( 'https', 'http' ) ) : '';
	$out['api_url'] = untrailingslashit( $url );
	$color          = isset( $in['primary_color'] ) ? sanitize_hex_color( $in['primary_color'] ) : '';
	$out['primary_color'] = $color ? $color : $d['primary_color'];
	$out['position']      = ( isset( $in['position'] ) && 'left' === $in['position'] ) ? 'left' : 'right';
	$out['auto_open_ms']  = isset( $in['auto_open_ms'] ) ? max( 0, min( 120000, absint( $in['auto_open_ms'] ) ) ) : 0;
	$out['exclude_paths'] = isset( $in['exclude_paths'] ) ? sanitize_textarea_field( $in['exclude_paths'] ) : '';
	$out['hide_on_shop']  = empty( $in['hide_on_shop'] ) ? 0 : 1;
	if ( $out['enabled'] && '' === $out['api_url'] && ! ( defined( 'PF_CHATBOT_API_URL' ) && PF_CHATBOT_API_URL ) ) {
		add_settings_error( PF_CHATBOT_OPTION, 'pf_no_url', __( 'Add the chatbot API URL before enabling the widget.', 'primewise-chatbot' ) );
		$out['enabled'] = 0;
	}
	return $out;
}

/** Should the widget load on this request? */
function pf_chatbot_should_load( $s ) {
	if ( is_admin() || is_feed() || is_robots() || is_embed() || wp_doing_ajax() ) {
		return false;
	}
	if ( empty( $s['enabled'] ) || empty( $s['api_url'] ) ) {
		return false;
	}
	// Don't distract from payment pages.
	if ( ! empty( $s['hide_on_shop'] ) && function_exists( 'is_checkout' ) && ( is_checkout() || is_cart() || is_account_page() ) ) {
		return false;
	}
	$path = isset( $_SERVER['REQUEST_URI'] ) ? wp_parse_url( wp_unslash( $_SERVER['REQUEST_URI'] ), PHP_URL_PATH ) : '';
	foreach ( preg_split( '/\r\n|\r|\n/', (string) $s['exclude_paths'] ) as $p ) {
		$p = trim( $p );
		if ( '' !== $p && 0 === strpos( (string) $path, '/' . ltrim( $p, '/' ) ) ) {
			return false;
		}
	}
	return (bool) apply_filters( 'pf_chatbot_should_load', true );
}

add_action( 'wp_enqueue_scripts', function () {
	$s = pf_chatbot_settings();
	if ( ! pf_chatbot_should_load( $s ) ) {
		return;
	}
	$file = plugin_dir_path( __FILE__ ) . 'assets/primewise-chatbot.js';
	if ( ! file_exists( $file ) ) {
		return;
	}
	wp_register_script(
		'primewise-chatbot',
		plugins_url( 'assets/primewise-chatbot.js', __FILE__ ),
		array(),
		PF_CHATBOT_VERSION . '.' . filemtime( $file ),
		array( 'in_footer' => true, 'strategy' => 'defer' )
	);
	$config = array(
		'apiUrl'       => $s['api_url'],
		'primaryColor' => $s['primary_color'],
		'position'     => $s['position'],
		'autoOpenMs'   => (int) $s['auto_open_ms'],
	);
	wp_add_inline_script( 'primewise-chatbot', 'window.PrimewiseChatbotConfig=' . wp_json_encode( $config ) . ';', 'before' );
	wp_enqueue_script( 'primewise-chatbot' );
} );

/* ---------------------------- Settings page ---------------------------- */

add_action( 'admin_menu', function () {
	add_options_page( 'Primewise Chatbot', 'Primewise Chatbot', 'manage_options', 'primewise-chatbot', 'pf_chatbot_render_settings' );
} );

add_action( 'admin_init', function () {
	register_setting( 'pf_chatbot', PF_CHATBOT_OPTION, array( 'sanitize_callback' => 'pf_chatbot_sanitize' ) );
} );

add_filter( 'plugin_action_links_' . plugin_basename( __FILE__ ), function ( $links ) {
	array_unshift( $links, '<a href="' . esc_url( admin_url( 'options-general.php?page=primewise-chatbot' ) ) . '">Settings</a>' );
	return $links;
} );

function pf_chatbot_render_settings() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$s = pf_chatbot_settings();
	$n = PF_CHATBOT_OPTION;
	?>
	<div class="wrap">
		<h1>Primewise Chatbot</h1>
		<?php settings_errors( PF_CHATBOT_OPTION ); ?>
		<form method="post" action="options.php">
			<?php settings_fields( 'pf_chatbot' ); ?>
			<table class="form-table" role="presentation">
				<tr><th scope="row">Enable widget</th><td>
					<label><input type="checkbox" name="<?php echo esc_attr( $n ); ?>[enabled]" value="1" <?php checked( $s['enabled'], 1 ); ?>> Show the chat bubble on the site</label>
				</td></tr>
				<tr><th scope="row"><label for="pf_api_url">API URL</label></th><td>
					<input id="pf_api_url" class="regular-text code" type="url" name="<?php echo esc_attr( $n ); ?>[api_url]" value="<?php echo esc_attr( $s['api_url'] ); ?>" placeholder="https://chatbot-api.example.com">
					<p class="description">Base URL of the chatbot API service (no trailing slash). Must use HTTPS in production. Can be pinned in wp-config.php with <code>PF_CHATBOT_API_URL</code>.</p>
				</td></tr>
				<tr><th scope="row"><label for="pf_color">Brand colour</label></th><td>
					<input id="pf_color" type="text" name="<?php echo esc_attr( $n ); ?>[primary_color]" value="<?php echo esc_attr( $s['primary_color'] ); ?>" class="small-text" pattern="#[0-9a-fA-F]{6}">
				</td></tr>
				<tr><th scope="row">Position</th><td>
					<select name="<?php echo esc_attr( $n ); ?>[position]">
						<option value="right" <?php selected( $s['position'], 'right' ); ?>>Bottom right</option>
						<option value="left" <?php selected( $s['position'], 'left' ); ?>>Bottom left</option>
					</select>
				</td></tr>
				<tr><th scope="row"><label for="pf_auto">Auto-open after (ms)</label></th><td>
					<input id="pf_auto" type="number" min="0" max="120000" step="500" name="<?php echo esc_attr( $n ); ?>[auto_open_ms]" value="<?php echo esc_attr( $s['auto_open_ms'] ); ?>" class="small-text"> <span class="description">0 = never auto-open.</span>
				</td></tr>
				<tr><th scope="row">WooCommerce pages</th><td>
					<label><input type="checkbox" name="<?php echo esc_attr( $n ); ?>[hide_on_shop]" value="1" <?php checked( $s['hide_on_shop'], 1 ); ?>> Hide on cart, checkout and account pages</label>
				</td></tr>
				<tr><th scope="row"><label for="pf_ex">Exclude paths</label></th><td>
					<textarea id="pf_ex" name="<?php echo esc_attr( $n ); ?>[exclude_paths]" rows="4" class="large-text code" placeholder="/login&#10;/members"><?php echo esc_textarea( $s['exclude_paths'] ); ?></textarea>
					<p class="description">One path prefix per line. The widget is not loaded on matching URLs.</p>
				</td></tr>
			</table>
			<?php submit_button(); ?>
		</form>
	</div>
	<?php
}
